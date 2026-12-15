const router = require("express").Router();
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const db = require("../db");

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!email || !password || email.length > 254 || password.length > 200) {
      return res.status(400).json({ error: "Enter a valid email address and password." });
    }
    const user = db.prepare("SELECT id,name,email,password_hash,role,active,profile_image,bio FROM users WHERE email=? COLLATE NOCASE").get(email);
    const valid = user && user.active && await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: "The email or password is incorrect." });

    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.user = { id: user.id };
      req.session.csrfToken = crypto.randomBytes(32).toString("hex");
      req.session.save(saveError => {
        if (saveError) return next(saveError);
        const { password_hash, ...safeUser } = user;
        res.json({ user: safeUser, csrfToken: req.session.csrfToken });
      });
    });
  } catch (error) { next(error); }
});

router.post("/logout", (req, res, next) => {
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie("zafariflow.sid");
    res.json({ message: "Signed out." });
  });
});
module.exports = router;
