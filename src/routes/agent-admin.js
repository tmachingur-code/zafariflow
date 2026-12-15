
const router = require("express").Router();
const bcrypt = require("bcryptjs");
const db = require("../db");
const { logActivity } = require("../utils/audit");

const FIXED_COMMISSION = 35;

function getNextReferralCode() {
  const codes = db.prepare(`
    SELECT referral_code FROM agent_profiles
  `).all();

  let highestNumber = 0;

  for (const row of codes) {
    const match = /^ZAF-SELL-(\d+)$/.exec(row.referral_code);
    if (match) {
      highestNumber = Math.max(highestNumber, Number(match[1]));
    }
  }

  return `ZAF-SELL-${String(highestNumber + 1).padStart(3, "0")}`;
}

router.get("/", (req, res) => {
  const rows = db.prepare(`
    SELECT
      u.id, u.name, u.email, u.active, u.created_at,
      p.referral_code,
      ${FIXED_COMMISSION} AS commission_amount,
      (
        SELECT COUNT(*) FROM referrals r WHERE r.agent_id = u.id
      ) AS referral_count
    FROM users u
    JOIN agent_profiles p ON p.user_id = u.id
    WHERE u.role = 'agent'
    ORDER BY u.created_at DESC
  `).all();

  res.json(rows);
});

router.post("/", (req, res) => {
  const name = String(req.body?.name || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  if (
    !name ||
    name.length > 100 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 12 ||
    password.length > 200
  ) {
    return res.status(400).json({
      error: "Enter a valid name, email and password of at least 12 characters."
    });
  }

  const create = db.transaction(() => {
    const referralCode = getNextReferralCode();

    const result = db.prepare(`
      INSERT INTO users (name, email, password_hash, role)
      VALUES (?, ?, ?, 'agent')
    `).run(name, email, bcrypt.hashSync(password, 12));

    const id = Number(result.lastInsertRowid);

    db.prepare(`
      INSERT INTO agent_profiles
        (user_id, referral_code, commission_rate)
      VALUES (?, ?, ?)
    `).run(id, referralCode, FIXED_COMMISSION);

    logActivity(
      null,
      req.user.id,
      "Agent account created",
      `Agent #${id} (${email}) created with referral code ${referralCode} and fixed USD $${FIXED_COMMISSION} commission.`
    );

    return {
      id,
      name,
      email,
      referral_code: referralCode,
      commission_amount: FIXED_COMMISSION,
      currency: "USD"
    };
  });

  try {
    res.status(201).json(create());
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) {
      return res.status(409).json({
        error: "An account with that email or referral code already exists."
      });
    }
    throw error;
  }
});

router.patch("/:id", (req, res) => {
  const id = Number(req.params.id);

  const agent = db.prepare(`
    SELECT id, name, active
    FROM users
    WHERE id = ? AND role = 'agent'
  `).get(id);

  if (!agent) {
    return res.status(404).json({ error: "Agent not found." });
  }

  const active = req.body?.active ? 1 : 0;

  db.prepare("UPDATE users SET active = ? WHERE id = ?")
    .run(active, id);

  logActivity(
    null,
    req.user.id,
    "Agent account updated",
    `${agent.name} ${active ? "activated" : "deactivated"}.`
  );

  res.json({ id, active: Boolean(active) });
});

module.exports = router;
