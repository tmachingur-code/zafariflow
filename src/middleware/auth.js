const db = require("../db");

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Please sign in." });
  const user = db.prepare("SELECT id, name, email, role, active, archived_at, totp_enabled FROM users WHERE id = ?").get(req.session.user.id);
  if (!user || !user.active || user.archived_at) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: "Your account is inactive. Contact an administrator." });
  }
  if (user.role === "admin" && (!user.totp_enabled || !req.session.user.twoFactorVerified)) {
    return res.status(401).json({ error: "Administrator two-factor authentication is required. Please sign in again.", twoFactorRequired: true });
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
