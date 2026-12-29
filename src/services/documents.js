const { pool, transaction } = require('../db/pool');
const { forbidden, notFound } = require('../lib/errors');
const { today, daysBetween } = require('../lib/dates');
const audit = require('./audit');

const NAMES = { qid: 'QID', passport: 'Passport', visa: 'Visa', health_card: 'Health card', contract: 'Contract' };

function present(row) {
  const days_left = daysBetween(today(), row.expiry_date);
  const status = days_left < 0 ? 'expired' : days_left <= 30 ? 'urgent' : days_left <= 90 ? 'soon' : 'valid';
  return { ...row, type_name: NAMES[row.type], days_left, status };
}

/** HR sees all documents. Everyone else sees only their own. */
async function list(user, { employee_id, within } = {}) {
  const owner = user.role === 'admin' ? employee_id ?? null : user.employee_id;
  if (user.role !== 'admin') {
    if (employee_id && employee_id !== user.employee_id) throw forbidden();
    if (!owner) return [];
  }
  const { rows } = await pool.query(
    `SELECT d.id, d.employee_id, e.first_name || ' ' || e.last_name AS employee_name, e.department, d.type, d.last_four, d.expiry_date
       FROM documents d JOIN employees e ON e.id = d.employee_id
      WHERE e.archived_at IS NULL AND ($1::int IS NULL OR d.employee_id = $1)
        AND ($2::int IS NULL OR d.expiry_date <= $3::date + $2::int)
      ORDER BY d.expiry_date, d.id LIMIT 500`,
    [owner, within ?? null, today()],
  );
  return rows.map(present);
}

/** One document of each type per person: saving a renewed QID replaces the old one. */
function save(user, data) {
  return transaction(async (db) => {
    const { rows: people } = await db.query("SELECT first_name || ' ' || last_name AS name FROM employees WHERE id = $1 AND archived_at IS NULL", [data.employee_id]);
    if (!people[0]) throw notFound('Employee');
    const { rows } = await db.query(
      `INSERT INTO documents (employee_id, type, last_four, expiry_date) VALUES ($1, $2, $3, $4)
       ON CONFLICT (employee_id, type) DO UPDATE SET last_four = excluded.last_four, expiry_date = excluded.expiry_date
       RETURNING id, employee_id, type, last_four, expiry_date`,
      [data.employee_id, data.type, data.last_four || null, data.expiry_date],
    );
    await audit.record(db, user, { action: 'saved', entity: 'document', id: rows[0].id, summary: `Saved ${NAMES[data.type]} for ${people[0].name}, expires ${data.expiry_date}` });
    return present(rows[0]);
  });
}

function remove(user, id) {
  return transaction(async (db) => {
    const { rows } = await db.query(
      `DELETE FROM documents d USING employees e WHERE d.id = $1 AND e.id = d.employee_id
       RETURNING d.type, e.first_name || ' ' || e.last_name AS name`,
      [id],
    );
    if (!rows[0]) throw notFound('Document');
    await audit.record(db, user, { action: 'deleted', entity: 'document', id, summary: `Deleted ${NAMES[rows[0].type]} of ${rows[0].name}` });
  });
}

module.exports = { list, save, remove, NAMES };
