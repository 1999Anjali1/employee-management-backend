const { pool } = require('../db/pool');

/** Pass the transaction client as `db`, so the change and its log entry are saved together. */
function record(db, user, { action, entity, id = null, summary, changes = null }) {
  return db.query(
    `INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, summary, changes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [user.id, user.name, action, entity, id, summary, changes && JSON.stringify(changes)],
  );
}

/** The fields that differ, as { field: { from, to } }. */
function diff(before, after, fields) {
  const changes = {};
  for (const field of fields) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (from !== to) changes[field] = { from, to };
  }
  return changes;
}

async function list({ entity, page, pageSize }) {
  const { rows } = await pool.query(
    `SELECT id, actor_name, action, entity, entity_id, summary, changes, created_at, count(*) OVER () AS total
       FROM audit_logs WHERE $1::text IS NULL OR entity = $1
      ORDER BY id DESC LIMIT $2 OFFSET $3`,
    [entity ?? null, pageSize, (page - 1) * pageSize],
  );
  return { items: rows.map(({ total: _total, ...row }) => row), total: rows[0]?.total ?? 0, page, pageSize };
}

module.exports = { record, diff, list };
