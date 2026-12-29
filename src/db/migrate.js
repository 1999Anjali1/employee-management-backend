const fs = require('fs');
const path = require('path');
const { pool, transaction } = require('./pool');

const DIR = path.join(__dirname, 'migrations');

/** Applies each SQL file in migrations/ once, in order. Safe to run on every start. */
async function migrate() {
  await transaction(async (db) => {
    // Two servers starting together must not run the same migration twice.
    await db.query('SELECT pg_advisory_xact_lock(727001)');
    await db.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await db.query('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    for (const name of fs.readdirSync(DIR).sort()) {
      if (done.has(name)) continue;
      await db.query(fs.readFileSync(path.join(DIR, name), 'utf8'));
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      console.log(`Applied migration ${name}`);
    }
  });
}

module.exports = { migrate };

if (require.main === module) {
  migrate()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
