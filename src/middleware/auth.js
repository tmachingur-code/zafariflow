const db = require("../db");

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Please sign in." });
  const user = db.prepare("SELECT id, name, email, role, active FROM users WHERE id = ?").get(req.session.user.id);
  if (!user || !user.active) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: "Your account is inactive. Contact an administrator." });
  }
  req.user = user;
  next();
}
function requireRole(role) {
  return (req, res, next) => req.user?.role === role
    ? next()
    : res.status(403).json({ error: "You do not have permission to perform this action." });
}
module.exports = { requireAuth, requireRole };
