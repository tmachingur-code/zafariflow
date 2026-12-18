require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const crypto = require("crypto");
const db = require("./src/db");
const { requireAuth, requireRole } = require("./src/middleware/auth");
const { csrfProtection } = require("./src/middleware/csrf");
const authRoutes = require("./src/routes/auth");
const adminRoutes = require("./src/routes/admin");
const developerRoutes = require("./src/routes/developer");
const agentRoutes = require("./src/routes/agent");
const profileRoutes = require("./src/routes/profile");
const notificationRoutes = require("./src/routes/notifications");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  if (isProduction) throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters in production.");
  console.warn("WARNING: Set SESSION_SECRET to a random value of at least 32 characters.");
}
if (isProduction) app.set("trust proxy", 1);

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
// A 5 MB image becomes roughly 6.7 MB when sent as base64 JSON.
app.use(express.json({ limit: "8mb" }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));

app.use(session({
  name: "zafariflow.sid",
  store: new SQLiteStore({
    db: "sessions.sqlite",
    dir: path.join(__dirname, "data"),
    table: "sessions",
    concurrentDB: true
  }),
  secret: process.env.SESSION_SECRET || crypto.randomBytes(48).toString("hex"),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: "strict",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

app.use((req, res, next) => {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  res.locals.csrfToken = req.session.csrfToken;
  next();
});
app.use(csrfProtection);
app.use("/api/auth/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false }));
app.use("/api/auth/2fa", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false }));
app.use("/api/auth", authRoutes);
app.use("/api/admin", requireAuth, requireRole("admin"), adminRoutes);
app.use("/api/developer", requireAuth, requireRole("developer"), developerRoutes);
app.use("/api/agent", requireAuth, requireRole("agent"), agentRoutes);
app.use("/api/profile", requireAuth, profileRoutes);
app.use("/api/notifications", requireAuth, notificationRoutes);

app.get("/api/me", requireAuth, (req, res) => {
  const user = db.prepare("SELECT id,name,email,role,active,bio,profile_image FROM users WHERE id=?").get(req.session.user.id);
  res.json({ user, csrfToken: req.session.csrfToken });
});
app.get("/api/csrf", (req, res) => res.json({ csrfToken: req.session.csrfToken }));

app.use(express.static(path.join(__dirname, "public"), { dotfiles: "deny", index: false }));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use((err, req, res, next) => {
  console.error("Request failed:", err.message);
  res.status(err.status || 500).json({ error: isProduction ? "Something went wrong. Please try again." : err.message || "Something went wrong." });
});

const server = app.listen(PORT, "127.0.0.1", () => console.log(`ZafariFlow running at http://localhost:${PORT}`));
function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
