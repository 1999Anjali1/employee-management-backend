const { pool, transaction } = require('../db/pool');
const { badRequest, conflict, forbidden, notFound } = require('../lib/errors');
const { addDays, today, workingDays } = require('../lib/dates');
const audit = require('./audit');

const SELECT = `
  SELECT r.id, r.employee_id, e.first_name || ' ' || e.last_name AS employee_name, e.department, e.manager_id,
         r.type, t.name AS type_name, r.start_date, r.end_date, r.days, r.reason, r.status,
         r.decision_note, r.decided_at, d.name AS decided_by_name, r.created_at
    FROM leave_requests r
    JOIN employees e ON e.id = r.employee_id
    JOIN leave_types t ON t.code = r.type
    LEFT JOIN users d ON d.id = r.decided_by`;

const canDecide = (user, request) =>
  request.employee_id !== user.employee_id &&
  (user.role === 'admin' || (user.role === 'manager' && user.employee_id !== null && request.manager_id === user.employee_id));

const present = (user, { manager_id, ...row }) => ({
  ...row,
  can_decide: row.status === 'pending' && canDecide(user, { ...row, manager_id }),
  can_cancel: row.employee_id === user.employee_id && (row.status === 'pending' || (row.status === 'approved' && row.start_date > today())),
});

async function balances(db, employeeId, year) {
  const { rows } = await db.query(
    `SELECT t.code, t.name, t.days_per_year AS entitled,
            coalesce(sum(r.days) FILTER (WHERE r.status = 'approved'), 0) AS used,
            coalesce(sum(r.days) FILTER (WHERE r.status = 'pending'), 0) AS pending
       FROM leave_types t
       LEFT JOIN leave_requests r ON r.type = t.code AND r.employee_id = $1 AND extract(year FROM r.start_date) = $2
      GROUP BY t.code ORDER BY t.sort`,
    [employeeId, year],
  );
  return rows.map((r) => ({ ...r, remaining: r.entitled === null ? null : r.entitled - r.used - r.pending }));
}

function myBalances(user, year = Number(today().slice(0, 4))) {
  return user.employee_id ? balances(pool, user.employee_id, year) : [];
}

/** Checks a request without saving it. The agent uses this before it proposes a request. */
async function preview(db, employeeId, { type, start_date, end_date }) {
  if (end_date < start_date) throw badRequest('The end date is before the start date.', { end_date: 'Must be on or after the start date.' });
  if (start_date.slice(0, 4) !== end_date.slice(0, 4)) {
    throw badRequest('Leave that crosses into a new year needs two requests, one for each year.', { end_date: 'Must be in the same year.' });
  }
  const oldest = type === 'sick' ? addDays(today(), -14) : today();
  if (start_date < oldest) {
    throw badRequest(type === 'sick' ? 'Sick leave can start at most 14 days ago.' : 'Leave cannot start in the past.', { start_date: 'Too early.' });
  }
  if (start_date > addDays(today(), 366)) throw badRequest('Leave can be requested up to a year ahead.', { start_date: 'Too far ahead.' });
  const days = workingDays(start_date, end_date);
  if (!days) throw badRequest('These dates are all weekend days (Friday and Saturday).', { start_date: 'No working days.' });

  const { rows: overlap } = await db.query(
    `SELECT start_date, end_date FROM leave_requests
      WHERE employee_id = $1 AND status IN ('pending', 'approved') AND start_date <= $3 AND end_date >= $2 LIMIT 1`,
    [employeeId, start_date, end_date],
  );
  if (overlap[0]) throw conflict(`You already have leave from ${overlap[0].start_date} to ${overlap[0].end_date}.`);

  const balance = (await balances(db, employeeId, Number(start_date.slice(0, 4)))).find((b) => b.code === type);
  if (!balance) throw badRequest('Choose a leave type.', { type: 'Unknown leave type.' });
  if (balance.remaining !== null && days > balance.remaining) {
    throw badRequest(`This needs ${days} days, but you have ${balance.remaining} days of ${balance.name.toLowerCase()} left.`, { end_date: 'Not enough balance.' });
  }
  return { days, type_name: balance.name, remaining_after: balance.remaining === null ? null : balance.remaining - days };
}

function request(user, data) {
  if (!user.employee_id) throw badRequest('Your account is not linked to an employee record.');
  return transaction(async (db) => {
    // Lock the employee first, so two requests sent together cannot both use the last days.
    await db.query('SELECT 1 FROM employees WHERE id = $1 FOR UPDATE', [user.employee_id]);
    const { days, type_name } = await preview(db, user.employee_id, data);
    const { rows } = await db.query(
      `INSERT INTO leave_requests (employee_id, type, start_date, end_date, days, reason)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [user.employee_id, data.type, data.start_date, data.end_date, days, data.reason || ''],
    );
    await audit.record(db, user, {
      action: 'requested', entity: 'leave', id: rows[0].id,
      summary: `Requested ${type_name.toLowerCase()}, ${data.start_date} to ${data.end_date}`,
    });
    return rows[0].id;
  }).then((id) => get(user, id));
}

async function get(user, id) {
  const { rows } = await pool.query(`${SELECT} WHERE r.id = $1`, [id]);
  const row = rows[0];
  if (!row || (row.employee_id !== user.employee_id && !canDecide(user, row))) throw notFound('Leave request');
  return present(user, row);
}

function decide(user, id, approve, note) {
  return transaction(async (db) => {
    // The row lock makes a second approver wait, and then see that it is already decided.
    const { rows } = await db.query(
      `SELECT r.*, e.manager_id, e.first_name || ' ' || e.last_name AS employee_name
         FROM leave_requests r JOIN employees e ON e.id = r.employee_id WHERE r.id = $1 FOR UPDATE OF r`,
      [id],
    );
    const row = rows[0];
    if (!row) throw notFound('Leave request');
    if (row.employee_id === user.employee_id) throw forbidden('You cannot decide your own leave request.');
    if (!canDecide(user, row)) throw notFound('Leave request');
    if (row.status !== 'pending') throw conflict(`This request was already ${row.status}.`);
    const status = approve ? 'approved' : 'rejected';
    await db.query('UPDATE leave_requests SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1', [id, status, user.id, note || null]);
    await audit.record(db, user, { action: status, entity: 'leave', id, summary: `${approve ? 'Approved' : 'Rejected'} leave for ${row.employee_name}, ${row.start_date} to ${row.end_date}` });
  }).then(() => get(user, id));
}

function cancel(user, id) {
  return transaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM leave_requests WHERE id = $1 AND employee_id = $2 FOR UPDATE', [id, user.employee_id]);
    const row = rows[0];
    if (!row) throw notFound('Leave request');
    if (!present(user, row).can_cancel) throw conflict('Only pending leave, or approved leave that has not started, can be cancelled.');
    await db.query("UPDATE leave_requests SET status = 'cancelled' WHERE id = $1", [id]);
    await audit.record(db, user, { action: 'cancelled', entity: 'leave', id, summary: `Cancelled leave, ${row.start_date} to ${row.end_date}` });
  }).then(() => get(user, id));
}

/** scope 'mine' is the user's own leave. scope 'team' is what they may decide: direct reports, or everyone for HR. */
async function list(user, { scope = 'mine', status, page = 1, pageSize = 20 }) {
  if (scope === 'team' && user.role === 'employee') throw forbidden();
  const { rows } = await pool.query(
    `${SELECT.replace('SELECT', 'SELECT count(*) OVER () AS total,')}
      WHERE ($1::text IS NULL OR r.status = $1) AND e.archived_at IS NULL
        AND CASE WHEN $2 = 'mine' THEN r.employee_id = $3
                 ELSE r.employee_id IS DISTINCT FROM $3 AND ($4 = 'admin' OR e.manager_id = $3) END
      ORDER BY (r.status = 'pending') DESC, CASE WHEN r.status = 'pending' THEN r.start_date END, r.start_date DESC, r.id DESC LIMIT $5 OFFSET $6`,
    [status || null, scope, user.employee_id, user.role, pageSize, (page - 1) * pageSize],
  );
  return { items: rows.map(({ total: _total, ...r }) => present(user, r)), total: rows[0]?.total ?? 0, page, pageSize };
}

/**
 * Who is away between two dates. Everyone may know that a colleague is away,
 * but the kind of leave (sick, for example) is private: only HR, the manager and the person see it.
 */
async function calendar(user, { from, to, department }) {
  const { rows } = await pool.query(
    `${SELECT} WHERE r.status = 'approved' AND e.archived_at IS NULL AND r.start_date <= $2 AND r.end_date >= $1
        AND ($3::text IS NULL OR e.department ILIKE $3)
      ORDER BY r.start_date, employee_name LIMIT 500`,
    [from, to, department || null],
  );
  return rows.map((r) => {
    const mayKnow = r.employee_id === user.employee_id || user.role === 'admin' || (user.role === 'manager' && r.manager_id === user.employee_id);
    return {
      id: r.id, employee_id: r.employee_id, employee_name: r.employee_name, department: r.department,
      start_date: r.start_date, end_date: r.end_date, days: r.days, type_name: mayKnow ? r.type_name : 'Away',
    };
  });
}

const types = async () => (await pool.query('SELECT code, name, days_per_year FROM leave_types ORDER BY sort')).rows;

module.exports = { balances, myBalances, preview, request, decide, cancel, list, get, calendar, types };
