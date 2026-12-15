const db = require("../db");

function createNotification({ userId, actorId = null, type = "general", title, message, targetPage = null, targetId = null }) {
  if (!Number.isSafeInteger(Number(userId)) || Number(userId) <= 0 || !title || !message) return null;
  if (actorId && Number(actorId) === Number(userId)) return null;

  const result = db.prepare(`
    INSERT INTO notifications (user_id, actor_id, type, title, message, target_page, target_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(Number(userId), actorId || null, String(type).slice(0, 40), String(title).slice(0, 160), String(message).slice(0, 500), targetPage, targetId || null);
  return Number(result.lastInsertRowid);
}

function notifyAdmins({ actorId = null, type, title, message, targetPage = "dashboard", targetId = null }) {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  return admins.map(admin => createNotification({ userId: admin.id, actorId, type, title, message, targetPage, targetId })).filter(Boolean);
}

module.exports = { createNotification, notifyAdmins };
