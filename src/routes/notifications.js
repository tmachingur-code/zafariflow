const router = require("express").Router();
const db = require("../db");

router.get("/", (req, res) => {
  const userId = req.user.id;
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
  const notifications = db.prepare(`
    SELECT id, type, title, message, target_page, target_id, is_read, created_at
    FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(userId, limit);
  const unreadCount = db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0").get(userId).count;
  res.json({ notifications, unreadCount });
});

router.patch("/:id/read", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid notification ID." });
  const result = db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?").run(id, req.user.id);
  if (!result.changes) return res.status(404).json({ error: "Notification not found." });
  res.json({ id, is_read: 1 });
});

router.patch("/read-all", (req, res) => {
  const result = db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0").run(req.user.id);
  res.json({ updated: result.changes });
});

module.exports = router;
