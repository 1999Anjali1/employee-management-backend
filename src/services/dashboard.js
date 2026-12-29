const { pool } = require('../db/pool');
const { addDays, today } = require('../lib/dates');
const leave = require('./leave');
const documents = require('./documents');

/** Each role gets a different dashboard: HR sees the company, a manager the team, an employee themselves. */
async function dashboard(user) {
  const now = today();
  const [balances, mine, away, myDocuments] = await Promise.all([
    leave.myBalances(user),
    user.employee_id ? leave.list(user, { scope: 'mine', pageSize: 5 }).then((r) => r.items) : [],
    leave.calendar(user, { from: now, to: addDays(now, 13) }),
    user.employee_id ? documents.list({ ...user, role: 'employee' }) : [],
  ]);
  const result = { today: now, balances, my_leave: mine, away, my_documents: myDocuments };
  if (user.role === 'employee') return result;

  const pending = await leave.list(user, { scope: 'team', status: 'pending', pageSize: 6 });
  result.pending = { items: pending.items, total: pending.total };
  if (user.role === 'manager') {
    const { rows } = await pool.query(
      `SELECT id, first_name || ' ' || last_name AS name, position FROM employees WHERE manager_id = $1 AND archived_at IS NULL ORDER BY 2`,
      [user.employee_id],
    );
    return { ...result, team: rows };
  }

  const [totals, departments, expiring] = await Promise.all([
    pool.query(
      `SELECT count(*) AS employees, count(DISTINCT department) AS departments,
              count(*) FILTER (WHERE hire_date > $1::date - 90 AND hire_date <= $1::date) AS recent_hires
         FROM employees WHERE archived_at IS NULL`, [now]),
    pool.query('SELECT coalesce(department, \'None\') AS name, count(*) AS people FROM employees WHERE archived_at IS NULL GROUP BY 1 ORDER BY 2 DESC, 1'),
    documents.list(user, { within: 90 }),
  ]);
  return { ...result, totals: totals.rows[0], by_department: departments.rows, expiring };
}

module.exports = { dashboard };
