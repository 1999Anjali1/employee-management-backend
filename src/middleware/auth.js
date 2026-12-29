const jwt = require('jsonwebtoken');
const config = require('../config');
const { pool } = require('../db/pool');
const { AppError, forbidden } = require('../lib/errors');

const COOKIE = 'ems_session';
const HOURS = 8;
const cookieOptions = { httpOnly: true, secure: config.production, sameSite: 'strict', path: '/api' };

function startSession(res, user) {
  const token = jwt.sign({ sub: String(user.id), v: user.token_version }, config.jwtSecret, { expiresIn: `${HOURS}h` });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: HOURS * 3600 * 1000 });
}

const endSession = (res) => res.clearCookie(COOKIE, cookieOptions);

/**
 * Reads the session cookie and loads the user from the database on every request,
 * so a changed role, a password change or an archived employee takes effect at once.
 */
async function authenticate(req, res, next) {
  let claims;
  try {
    claims = jwt.verify(req.cookies[COOKIE] || '', config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new AppError(401, 'Please sign in.');
  }
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.role, u.employee_id, u.token_version, u.is_demo
       FROM users u LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.id = $1 AND e.archived_at IS NULL`,
    [claims.sub],
  );
  if (!rows[0] || rows[0].token_version !== claims.v) {
    endSession(res);
    throw new AppError(401, 'Your session has ended. Please sign in again.');
  }
  req.user = rows[0];
  next();
}

const allow = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw forbidden();
  next();
};

/** A plain HTML form on another site cannot send this header, which blocks cross-site requests. */
function requireAppHeader(req, _res, next) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'ems-suite') {
    throw forbidden('This request did not come from the app.');
  }
  next();
}

module.exports = { authenticate, allow, requireAppHeader, startSession, endSession };
