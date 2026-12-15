const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
function csrfProtection(req, res, next) {
  if (SAFE.has(req.method) || !req.path.startsWith("/api/")) return next();
  const supplied = req.get("x-csrf-token");
  if (!req.session.csrfToken || supplied !== req.session.csrfToken) {
    return res.status(403).json({ error: "Security token missing or expired. Refresh and try again." });
  }
  next();
}
module.exports = { csrfProtection };
