/** Demo data: a small, invented company. Dates are relative to today, so the demo never looks old. */
const bcrypt = require('bcryptjs');
const { pool, transaction } = require('./pool');
const { addDays, today, isWeekend, workingDays } = require('../lib/dates');

const DEMO_PASSWORD = 'demo12345';
const PEOPLE = [
  // first, last, department, position, salary, hired days ago, manager
  ['Mariam', 'Haddad', 'Human Resources', 'HR Manager', 19500, 2100, null],
  ['Daniel', 'Okafor', 'Engineering', 'Engineering Manager', 27000, 1850, null],
  ['Priya', 'Menon', 'Engineering', 'Senior Developer', 19000, 1320, 1],
  ['Omar', 'Siddiqui', 'Engineering', 'Frontend Developer', 14500, 640, 1],
  ['Lina', 'Castillo', 'Engineering', 'Backend Developer', 15000, 410, 1],
  ['Kenji', 'Mori', 'Engineering', 'QA Engineer', 12500, 205, 1],
  ['Sara', 'Lindqvist', 'Engineering', 'DevOps Engineer', 17500, 62, 1],
  ['Yusuf', 'Demir', 'Finance', 'Finance Manager', 24000, 1700, null],
  ['Grace', 'Mwangi', 'Finance', 'Accountant', 12000, 890, 7],
  ['Tomas', 'Novak', 'Finance', 'Payroll Specialist', 11500, 330, 7],
  ['Aisha', 'Rahman', 'Human Resources', 'Recruiter', 11000, 270, 0],
  ['Marco', 'Ferreira', 'Operations', 'Operations Manager', 22000, 1500, null],
  ['Nadia', 'Petrova', 'Operations', 'Logistics Coordinator', 10500, 720, 11],
  ['Samuel', 'Adeyemi', 'Operations', 'Site Supervisor', 11800, 150, 11],
  ['Hana', 'Suzuki', 'Marketing', 'Marketing Lead', 18500, 980, null],
  ['Leo', 'Bennett', 'Marketing', 'Content Designer', 10800, 95, 14],
  ['Fatima', 'Zahra', 'Marketing', 'Social Media Specialist', 9800, 34, 14],
  ['Arjun', 'Nair', 'Operations', 'Procurement Officer', 11200, 18, 11],
];
const DOCUMENTS = [
  // person, type, last four, days until expiry
  [3, 'qid', '4821', 12], [4, 'passport', '77K2', 26], [8, 'qid', '1093', -6], [12, 'health_card', '5530', 41], [5, 'visa', '9917', 58],
  [15, 'qid', '2264', 74], [13, 'contract', null, 88], [2, 'qid', '6718', 240], [2, 'passport', '3M81', 1100], [3, 'passport', '90L4', 640],
  [1, 'qid', '3349', 310], [0, 'qid', '7702', 420], [6, 'qid', '1186', 300], [9, 'passport', '55T9', 900], [16, 'visa', '4075', 150], [3, 'health_card', '6642', 200],
];
const LEAVE = [
  // person, type, starts in days, length, reason, status
  [2, 'annual', 1, 4, 'Family visit', 'approved'], [8, 'annual', -1, 6, 'Holiday', 'approved'], [12, 'sick', 0, 1, 'Flu', 'approved'],
  [3, 'annual', 12, 4, 'Trip with friends', 'pending'], [5, 'emergency', 5, 1, 'Moving house', 'pending'], [9, 'annual', 20, 9, 'Travelling home', 'pending'],
  [15, 'annual', 8, 2, 'Long weekend', 'approved'], [13, 'unpaid', 30, 6, 'Course', 'pending'], [6, 'annual', 15, 4, 'Holiday', 'approved'],
  [3, 'sick', -40, 1, 'Dentist', 'approved'], [3, 'annual', -75, 4, 'Holiday', 'approved'], [4, 'annual', -20, 2, 'Personal', 'rejected'],
];

/**
 * Runs on every start when DEMO_MODE is on. A pure demo database (every account is a demo account) is
 * rebuilt, so visitors always find fresh data. A database with any real data is never touched.
 */
async function seedDemo({ reset = false } = {}) {
  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(727002)');
    const { rows: demo } = await db.query('SELECT count(*) > 0 AND bool_and(is_demo) AS only FROM users');
    if (reset || demo[0].only) await db.query('TRUNCATE audit_logs, documents, leave_requests, users, employees RESTART IDENTITY CASCADE');
    const { rows } = await db.query('SELECT (SELECT count(*) FROM employees) + (SELECT count(*) FROM users) AS n');
    if (rows[0].n > 0) return false; // Never mix demo data into real data.

    const now = today();
    const ids = [];
    for (const [i, [first, last, department, position, salary, hired, manager]] of PEOPLE.entries()) {
      const result = await db.query(
        `INSERT INTO employees (first_name, last_name, email, phone, department, position, salary, hire_date, manager_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [first, last, `${first}.${last}@example.com`.toLowerCase(), `+974 5555 ${String(1000 + i * 37)}`, department, position, salary, addDays(now, -hired), manager === null ? null : ids[manager]],
      );
      ids.push(result.rows[0].id);
    }
    const accounts = [[0, 'admin'], [1, 'manager'], [3, 'employee'], [7, 'manager']];
    const users = [];
    for (const [person, role] of accounts) {
      const [first, last] = PEOPLE[person];
      const result = await db.query(
        'INSERT INTO users (name, email, password, role, employee_id, is_demo) VALUES ($1, $2, $3, $4, $5, true) RETURNING id, name',
        [`${first} ${last}`, role === 'manager' && person !== 1 ? 'finance@example.com' : `${role}@example.com`, password, role, ids[person]],
      );
      users.push(result.rows[0]);
    }
    for (const [person, type, lastFour, days] of DOCUMENTS) {
      await db.query('INSERT INTO documents (employee_id, type, last_four, expiry_date) VALUES ($1, $2, $3, $4)', [ids[person], type, lastFour, addDays(now, days)]);
    }
    for (const [person, type, startsIn, length, reason, status] of LEAVE) {
      let start = addDays(now, startsIn);
      while (isWeekend(start)) start = addDays(start, 1);
      let end = addDays(start, length - 1);
      while (isWeekend(end)) end = addDays(end, 1);
      // Leave cannot cross into a new year.
      if (end.slice(0, 4) !== start.slice(0, 4)) end = `${start.slice(0, 4)}-12-31`;
      const days = Math.max(1, workingDays(start, end));
      const decided = status !== 'pending';
      const { rows: created } = await db.query(
        `INSERT INTO leave_requests (employee_id, type, start_date, end_date, days, reason, status, decided_by, decided_at, decision_note, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() - interval '2 days') RETURNING id`,
        [ids[person], type, start, end, days, reason, status, decided ? users[0].id : null, decided ? new Date() : null, status === 'rejected' ? 'Two people are already away that week.' : null],
      );
      if (decided) {
        await db.query(
          `INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, summary) VALUES ($1, $2, $3, 'leave', $4, $5)`,
          [users[0].id, users[0].name, status, created[0].id, `${status === 'approved' ? 'Approved' : 'Rejected'} leave for ${PEOPLE[person][0]} ${PEOPLE[person][1]}, ${start} to ${end}`],
        );
      }
    }
    return true;
  });
}

module.exports = { seedDemo, DEMO_PASSWORD };

if (require.main === module) {
  const { migrate } = require('./migrate');
  migrate()
    .then(() => seedDemo({ reset: process.argv.includes('--reset') }))
    .then((created) => console.log(created ? 'Demo data created.' : 'The database already has data, so nothing was changed. Use --reset to delete everything and start again.'))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
