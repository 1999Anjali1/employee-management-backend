const { pool, transaction } = require('../db/pool');
const { badRequest, conflict, forbidden, notFound } = require('../lib/errors');
const audit = require('./audit');

const FIELDS = ['first_name', 'last_name', 'email', 'phone', 'department', 'position', 'salary', 'hire_date', 'manager_id'];
const SORTS = {
  name: 'e.first_name, e.last_name',
  department: 'e.department, e.first_name',
  hire_date: 'e.hire_date DESC NULLS LAST',
  hire_date_first: 'e.hire_date NULLS LAST',
};
const SELECT = `
  SELECT e.id, e.first_name, e.last_name, e.email, e.phone, e.department, e.position, e.salary, e.hire_date,
         e.manager_id, e.archived_at, m.first_name || ' ' || m.last_name AS manager_name,
         u.role AS account_role
    FROM employees e
    LEFT JOIN employees m ON m.id = e.manager_id
    LEFT JOIN users u ON u.employee_id = e.id`;

const fullName = (e) => `${e.first_name} ${e.last_name}`;

/**
 * The one place that decides which fields a person may see.
 * Everyone sees the directory. Salary is only for HR and the employee. Phone is also for the line manager.
 */
function visible(user, employee) {
  const self = user.employee_id !== null && employee.id === user.employee_id;
  const manages = user.role === 'manager' && user.employee_id !== null && employee.manager_id === user.employee_id;
  const { salary, phone, account_role, ...directory } = employee;
  const admin = user.role === 'admin';
  if (admin || self) directory.salary = salary;
  if (admin || self || manages) directory.phone = phone;
  if (admin) directory.account_role = account_role;
  return directory;
}

async function list(user, { q, department, status = 'active', sort = 'name', page = 1, pageSize = 10 }) {
  if (status === 'archived' && user.role !== 'admin') throw forbidden();
  const { rows } = await pool.query(
    `${SELECT.replace('SELECT', 'SELECT count(*) OVER () AS total,')}
      WHERE (e.archived_at IS NOT NULL) = ($1 = 'archived')
        AND ($2::text IS NULL OR e.first_name || ' ' || e.last_name || ' ' || e.email || ' ' || coalesce(e.position, '') ILIKE $2)
        AND ($3::text IS NULL OR e.department = $3)
      ORDER BY ${SORTS[sort]}, e.id LIMIT $4 OFFSET $5`,
    [status, q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null, department || null, pageSize, (page - 1) * pageSize],
  );
  return { items: rows.map(({ total: _total, ...row }) => visible(user, row)), total: rows[0]?.total ?? 0, page, pageSize };
}

async function get(user, id) {
  const { rows } = await pool.query(`${SELECT} WHERE e.id = $1`, [id]);
  if (!rows[0] || (rows[0].archived_at && user.role !== 'admin')) throw notFound('Employee');
  return visible(user, rows[0]);
}

async function departments() {
  const { rows } = await pool.query(
    'SELECT DISTINCT department FROM employees WHERE department IS NOT NULL AND archived_at IS NULL ORDER BY 1',
  );
  return rows.map((r) => r.department);
}

/** A manager must exist, be active, and not report (directly or not) to the person they manage. */
async function checkManager(db, employeeId, managerId) {
  if (!managerId) return;
  const { rows } = await db.query(
    `WITH RECURSIVE chain AS (
       SELECT id, manager_id FROM employees WHERE id = $1 AND archived_at IS NULL
       UNION SELECT e.id, e.manager_id FROM employees e JOIN chain c ON e.id = c.manager_id
     ) SELECT id FROM chain`,
    [managerId],
  );
  if (!rows.length) throw badRequest('Choose an active employee as the manager.', { manager_id: 'Not an active employee.' });
  if (rows.some((r) => r.id === employeeId)) {
    throw badRequest('This person already reports to the employee, so they cannot be the manager.', { manager_id: 'This would create a loop.' });
  }
}

const duplicateEmail = (err) => {
  if (err.code === '23505') throw conflict('Another employee already uses this email.');
  throw err;
};

function create(user, data) {
  return transaction(async (db) => {
    await checkManager(db, null, data.manager_id);
    const { rows } = await db.query(
      `INSERT INTO employees (${FIELDS.join(', ')}) VALUES (${FIELDS.map((_f, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      FIELDS.map((f) => data[f] ?? null),
    );
    await audit.record(db, user, { action: 'created', entity: 'employee', id: rows[0].id, summary: `Added ${fullName(data)}` });
    return rows[0].id;
  }).then((id) => get(user, id), duplicateEmail);
}

function update(user, id, data) {
  return transaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM employees WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [id]);
    if (!rows[0]) throw notFound('Employee');
    await checkManager(db, id, data.manager_id);
    const changes = audit.diff(rows[0], data, FIELDS);
    if (!Object.keys(changes).length) return;
    await db.query(
      `UPDATE employees SET ${FIELDS.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [id, ...FIELDS.map((f) => data[f] ?? null)],
    );
    // The log says that a salary changed, but not the amounts.
    if (changes.salary) changes.salary = { from: 'hidden', to: 'hidden' };
    await audit.record(db, user, { action: 'updated', entity: 'employee', id, summary: `Updated ${fullName(data)}`, changes });
  }).then(() => get(user, id), duplicateEmail);
}

/** Employees are archived, not deleted, so leave history and the audit log stay complete. */
function setArchived(user, id, archived) {
  if (id === user.employee_id) throw badRequest('You cannot archive your own record.');
  return transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE employees SET archived_at = CASE WHEN $2 THEN now() END
        WHERE id = $1 AND (archived_at IS NULL) = $2 RETURNING *`,
      [id, archived],
    );
    if (!rows[0]) throw notFound('Employee');
    if (archived) {
      await db.query("UPDATE leave_requests SET status = 'cancelled' WHERE employee_id = $1 AND status = 'pending'", [id]);
      await db.query('UPDATE employees SET manager_id = NULL WHERE manager_id = $1', [id]);
      await db.query('UPDATE users SET token_version = token_version + 1 WHERE employee_id = $1', [id]);
    }
    await audit.record(db, user, {
      action: archived ? 'archived' : 'restored', entity: 'employee', id,
      summary: `${archived ? 'Archived' : 'Restored'} ${fullName(rows[0])}`,
    });
  });
}

/** Pay range of current colleagues. Plain SQL: exact, explainable, and no salary leaves the database. */
async function salaryBand({ department, position }) {
  const query = (byPosition) =>
    pool.query(
      `SELECT count(*) AS people, min(salary) AS min, max(salary) AS max,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY salary)::numeric(12, 0) AS median
         FROM employees WHERE archived_at IS NULL AND salary IS NOT NULL AND department = $1
          AND ($2::text IS NULL OR position ILIKE $2)`,
      [department, byPosition ? position : null],
    );
  let basis = 'position';
  let { rows } = await query(true);
  if (!position || rows[0].people < 2) {
    basis = 'department';
    ({ rows } = await query(false));
  }
  return rows[0].people ? { ...rows[0], basis } : null;
}

module.exports = { list, get, departments, create, update, setArchived, salaryBand, fullName };
