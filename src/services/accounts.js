const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const config = require('../config');
const { pool, transaction } = require('../db/pool');
const { AppError, badRequest, conflict, forbidden, notFound } = require('../lib/errors');
const { sendPasswordLink } = require('./mailer');
const audit = require('./audit');

const ROUNDS = 10;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', ROUNDS);
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const present = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, employee_id: u.employee_id, is_demo: u.is_demo });

async function signIn(email, password) {
  const { rows } = await pool.query(
    'SELECT u.* FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE lower(u.email) = $1 AND e.archived_at IS NULL',
    [email],
  );
  // Always compare a hash, so the response time does not reveal which emails have an account.
  const matches = await bcrypt.compare(password, rows[0]?.password ?? DUMMY_HASH);
  if (!rows[0] || !matches) throw new AppError(401, 'The email or password is not correct.');
  return rows[0];
}

async function createLink(db, userId, hours) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query(`UPDATE users SET reset_token = $2, reset_token_expiry = now() + make_interval(hours => $3) WHERE id = $1`, [userId, sha256(token), hours]);
  return `${config.clientUrl}/reset-password?token=${token}`;
}

/** Always succeeds, so nobody can use it to find out who has an account. */
async function forgotPassword(email) {
  const { rows } = await pool.query('SELECT id, is_demo FROM users WHERE lower(email) = $1', [email]);
  if (!rows[0] || rows[0].is_demo) return;
  await sendPasswordLink(email, await createLink(pool, rows[0].id, 1), false);
}

async function resetPassword(token, password) {
  const hash = await bcrypt.hash(password, ROUNDS);
  const { rowCount } = await pool.query(
    `UPDATE users SET password = $2, reset_token = NULL, reset_token_expiry = NULL, token_version = token_version + 1
      WHERE reset_token = $1 AND reset_token_expiry > now()`,
    [sha256(token), hash],
  );
  if (!rowCount) throw badRequest('This link has expired or was already used. Ask for a new one.');
}

async function changePassword(user, current, next) {
  if (user.is_demo) throw forbidden('Demo accounts are shared, so their password cannot be changed.');
  const { rows } = await pool.query('SELECT password FROM users WHERE id = $1', [user.id]);
  if (!(await bcrypt.compare(current, rows[0].password))) {
    throw badRequest('Your current password is not correct.', { current_password: 'Not correct.' });
  }
  // A new token version signs out every other device.
  const result = await pool.query('UPDATE users SET password = $2, token_version = token_version + 1 WHERE id = $1 RETURNING *', [user.id, await bcrypt.hash(next, ROUNDS)]);
  return result.rows[0];
}

/** HR gives an employee access. The person chooses their own password through a one-time link. */
function invite(admin, employeeId, role) {
  if (admin.is_demo) throw forbidden('Inviting people is switched off in the demo.');
  return transaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM employees WHERE id = $1 AND archived_at IS NULL', [employeeId]);
    if (!rows[0]) throw notFound('Employee');
    const e = rows[0];
    const { rows: users } = await db.query(
      `INSERT INTO users (name, email, password, role, employee_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING RETURNING id`,
      [`${e.first_name} ${e.last_name}`, e.email.toLowerCase(), await bcrypt.hash(crypto.randomBytes(24).toString('hex'), ROUNDS), role, e.id],
    );
    if (!users[0]) throw conflict('This employee already has an account.');
    const link = await createLink(db, users[0].id, 72);
    await audit.record(db, admin, { action: 'invited', entity: 'account', id: employeeId, summary: `Gave ${e.first_name} ${e.last_name} access as ${role}` });
    return { email: e.email, link };
  }).then(async ({ email, link }) => {
    const sent = await sendPasswordLink(email, link, true).catch(() => false);
    return sent ? { sent } : { sent, link };
  });
}

function changeRole(admin, employeeId, role) {
  if (admin.is_demo) throw forbidden('Changing roles is switched off in the demo.');
  if (employeeId === admin.employee_id) throw badRequest('You cannot change your own role.');
  return transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE users u SET role = $2 FROM users old WHERE u.employee_id = $1 AND old.id = u.id RETURNING u.name, old.role AS old_role`,
      [employeeId, role],
    );
    if (!rows[0]) throw notFound('Account');
    await audit.record(db, admin, { action: 'updated', entity: 'account', id: employeeId, summary: `Changed the role of ${rows[0].name}`, changes: { role: { from: rows[0].old_role, to: role } } });
  });
}

module.exports = { signIn, forgotPassword, resetPassword, changePassword, invite, changeRole, createLink, present, ROUNDS };
