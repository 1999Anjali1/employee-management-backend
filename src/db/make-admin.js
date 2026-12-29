/** Creates the first HR admin, or promotes an existing account: npm run make-admin -- hr@company.com "Full Name" */
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool } = require('./pool');
const { migrate } = require('./migrate');
const { createLink } = require('../services/accounts');

async function main() {
  const [email, name = 'HR Admin'] = process.argv.slice(2);
  if (!email?.includes('@')) throw new Error('Usage: npm run make-admin -- hr@company.com "Full Name"');
  await migrate();
  const random = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  let { rows } = await pool.query("UPDATE users SET role = 'admin' WHERE lower(email) = lower($1) RETURNING id", [email]);
  if (!rows[0]) {
    // Link the account to the employee record with the same email, if there is one.
    const { rows: people } = await pool.query(
      'SELECT id FROM employees e WHERE lower(email) = lower($1) AND NOT EXISTS (SELECT 1 FROM users WHERE employee_id = e.id)',
      [email],
    );
    ({ rows } = await pool.query(
      "INSERT INTO users (name, email, password, role, employee_id) VALUES ($1, $2, $3, 'admin', $4) RETURNING id",
      [name, email.toLowerCase(), random, people[0]?.id ?? null],
    ));
  }
  console.log(`${email} is now an admin. Choose a password within 3 days:\n${await createLink(pool, rows[0].id, 72)}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
