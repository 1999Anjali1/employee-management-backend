const { Pool, types } = require('pg');
const config = require('../config');

// Keep DATE columns as 'YYYY-MM-DD' strings. As JS Dates they shift a day across time zones.
types.setTypeParser(types.builtins.DATE, (value) => value);
types.setTypeParser(types.builtins.NUMERIC, Number);
types.setTypeParser(types.builtins.INT8, Number);

const local = /localhost|127\.0\.0\.1|@db[:/]/.test(config.databaseUrl);
const pool = new Pool({ connectionString: config.databaseUrl, ssl: local ? false : { rejectUnauthorized: true } });
pool.on('error', (err) => console.error('Idle database client error:', err.message));

/** Runs `work` in one transaction: everything is saved, or nothing is. */
async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, transaction };
