const db = require('../db');
function logSecurityEvent(req, action, targetUserId = null, entityType = null, entityId = null, details = {}) {
  db.prepare(`INSERT INTO security_audit_logs(actor_id,target_user_id,action,entity_type,entity_id,details_json,ip_address,user_agent)
    VALUES(?,?,?,?,?,?,?,?)`).run(
    req?.user?.id || req?.session?.user?.id || null,
    targetUserId,
    action,
    entityType,
    entityId == null ? null : String(entityId),
    JSON.stringify(details),
    String(req?.ip || '').slice(0,100) || null,
    String(req?.get?.('user-agent') || '').slice(0,300) || null
  );
}
module.exports = { logSecurityEvent };
