const router = require("express").Router();
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const { logActivity } = require("../utils/audit");

const uploadDir = path.join(__dirname, "..", "..", "data", "profile-uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const allowed = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/webp", ".webp"]
]);

router.get("/", (req, res) => {
  const user = db.prepare("SELECT id,name,email,role,bio,profile_image,created_at FROM users WHERE id=?").get(req.user.id);
  res.json({ user });
});


router.get("/photo/:filename", (req, res) => {
  const filename = String(req.params.filename || "");
  const expectedPrefix = `user-${req.user.id}.`;
  if (!filename.startsWith(expectedPrefix) || !/^user-\d+\.(png|jpg|webp)$/.test(filename)) {
    return res.status(404).json({ error: "Profile image not found." });
  }
  const filePath = path.join(uploadDir, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: "Profile image not found." });
  res.setHeader("Cache-Control", "private, max-age=300");
  res.sendFile(filePath);
});

router.patch("/", (req, res) => {
  const name = String(req.body?.name || "").trim();
  const bio = String(req.body?.bio || "").trim();
  if (!name || name.length > 100 || bio.length > 500) {
    return res.status(400).json({ error: "Name is required (maximum 100 characters); bio must be 500 characters or fewer." });
  }
  let profileImage = undefined;
  if (req.body?.imageData) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.imageData));
    if (!match || !allowed.has(match[1])) return res.status(400).json({ error: "Upload a PNG, JPG or WebP image." });
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) return res.status(400).json({ error: "Profile image must be 5 MB or smaller." });
    const isPng = buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isWebp = buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
    if ((match[1] === "image/png" && !isPng) || (match[1] === "image/jpeg" && !isJpeg) || (match[1] === "image/webp" && !isWebp)) {
      return res.status(400).json({ error: "The uploaded file does not match its image type." });
    }
    const extension = allowed.get(match[1]);
    const filename = `user-${req.user.id}${extension}`;
    for (const ext of allowed.values()) {
      const oldPath = path.join(uploadDir, `user-${req.user.id}${ext}`);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    fs.writeFileSync(path.join(uploadDir, filename), buffer, { mode: 0o644 });
    profileImage = `/api/profile/photo/${filename}`;
  }
  if (profileImage) {
    db.prepare("UPDATE users SET name=?,bio=?,profile_image=? WHERE id=?").run(name,bio,profileImage,req.user.id);
  } else {
    db.prepare("UPDATE users SET name=?,bio=? WHERE id=?").run(name,bio,req.user.id);
  }
  logActivity(null, req.user.id, "Profile updated", "Personal profile details updated.");
  const user = db.prepare("SELECT id,name,email,role,bio,profile_image,created_at FROM users WHERE id=?").get(req.user.id);
  res.json({ user });
});

router.post("/password", async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  if (newPassword.length < 12 || newPassword.length > 200) return res.status(400).json({ error: "New password must be at least 12 characters." });
  const user = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) return res.status(400).json({ error: "Your current password is incorrect." });
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(await bcrypt.hash(newPassword, 12), req.user.id);
  logActivity(null, req.user.id, "Password changed", "User changed their password.");
  res.json({ message: "Password updated." });
});
module.exports = router;
