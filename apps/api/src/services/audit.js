const { query } = require('../db');

// Works with a pool or a transaction client. Admin and fleet APIs should reuse this for admin changes.
async function audit(db, { actorId = null, action, entity, entityId = null, meta = {}, ip = null }) {
  const runner = db && db.query ? db : { query };
  await runner.query(
    'INSERT INTO audit_log (actor_id, action, entity, entity_id, meta, ip) VALUES ($1,$2,$3,$4,$5,$6)',
    [actorId, action, entity, entityId ? String(entityId) : null, JSON.stringify(meta), ip]
  );
}
module.exports = { audit };
