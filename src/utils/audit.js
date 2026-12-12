const db = require("../db");
function logActivity(orderId, actorId, action, details = "") {
  db.prepare("INSERT INTO activity_logs (order_id, actor_id, action, details) VALUES (?, ?, ?, ?)")
    .run(orderId || null, actorId || null, action, details);
}
module.exports = { logActivity };
