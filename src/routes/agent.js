const router = require("express").Router();
const db = require("../db");
const { logActivity } = require("../utils/audit");
const { notifyAdmins } = require("../utils/notifications");

const FIXED_COMMISSION = 35;

function recordReferralEvent(referralId, eventType, description, actorId) {
  db.prepare(`
    INSERT INTO referral_timeline (referral_id, event_type, description, actor_id)
    VALUES (?, ?, ?, ?)
  `).run(referralId, eventType, description, actorId || null);
}

router.get("/dashboard", (req, res) => {
  const agentId = req.user.id;
  const referrals = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(status = 'submitted') AS submitted,
      SUM(status = 'qualified') AS qualified,
      SUM(status = 'converted') AS converted,
      SUM(status = 'rejected') AS rejected
    FROM referrals WHERE agent_id = ?
  `).get(agentId);

  const commissions = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'earned' THEN amount ELSE 0 END), 0) AS earned,
      COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) AS paid,
      COALESCE(SUM(CASE WHEN status = 'reversed' THEN amount ELSE 0 END), 0) AS reversed
    FROM commissions WHERE agent_id = ?
  `).get(agentId);

  const profile = db.prepare(`
    SELECT referral_code FROM agent_profiles WHERE user_id = ?
  `).get(agentId);

  res.json({
    referrals,
    commissions,
    profile: { ...profile, commission_amount: FIXED_COMMISSION, currency: "USD" }
  });
});

router.get("/referrals", (req, res) => {
  const rows = db.prepare(`
    SELECT r.id, r.customer_name, r.customer_email, r.customer_phone,
      r.business_need, r.status, r.created_at, r.updated_at, r.order_id,
      o.order_code, o.project_title
    FROM referrals r
    LEFT JOIN orders o ON o.id = r.order_id
    WHERE r.agent_id = ?
    ORDER BY r.created_at DESC
  `).all(req.user.id);
  res.json(rows);
});

router.get("/referrals/:id/timeline", (req, res) => {
  const referralId = Number(req.params.id);
  if (!Number.isSafeInteger(referralId) || referralId <= 0) {
    return res.status(400).json({ error: "Invalid referral ID." });
  }

  const referral = db.prepare(`
    SELECT id FROM referrals WHERE id = ? AND agent_id = ?
  `).get(referralId, req.user.id);

  if (!referral) return res.status(404).json({ error: "Referral not found." });

  const timeline = db.prepare(`
    SELECT t.id, t.event_type, t.description, t.created_at,
      u.name AS actor_name
    FROM referral_timeline t
    LEFT JOIN users u ON u.id = t.actor_id
    WHERE t.referral_id = ?
    ORDER BY t.created_at ASC, t.id ASC
  `).all(referralId);

  res.json(timeline);
});

router.post("/referrals", (req, res) => {
  const b = req.body || {};
  const customerName = String(b.customer_name || "").trim();
  const email = String(b.customer_email || "").trim().toLowerCase();
  const phone = String(b.customer_phone || "").trim();
  const need = String(b.business_need || "").trim();

  if (!customerName || !need) {
    return res.status(400).json({ error: "Customer name and referral details are required." });
  }
  if (customerName.length > 120 || email.length > 254 || phone.length > 40 || need.length > 2000) {
    return res.status(400).json({ error: "One or more fields exceed the allowed length." });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid customer email." });
  }

  const profile = db.prepare(`
    SELECT user_id FROM agent_profiles WHERE user_id = ?
  `).get(req.user.id);

  if (!profile) {
    return res.status(403).json({ error: "Your agent profile is not configured. Contact an administrator." });
  }

  const submitReferral = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO referrals (
        agent_id, customer_name, customer_email, customer_phone,
        business_need, commission_rate, referral_code
      ) VALUES (?, ?, ?, ?, ?, ?, (SELECT referral_code FROM agent_profiles WHERE user_id=?))
    `).run(req.user.id, customerName, email || null, phone || null, need, FIXED_COMMISSION, req.user.id);

    const referralId = Number(result.lastInsertRowid);
    recordReferralEvent(referralId, "submitted", "Referral submitted by agent.", req.user.id);
    logActivity(null, req.user.id, "Referral submitted", `Referral #${referralId} submitted.`);
    notifyAdmins({ actorId: req.user.id, type: "referral_submitted", title: "New agent referral", message: `${customerName} was referred by an agent.`, targetPage: "referrals", targetId: referralId });
    return referralId;
  });

  const referralId = submitReferral();
  res.status(201).json({
    id: referralId,
    status: "submitted",
    commission_amount: FIXED_COMMISSION,
    currency: "USD"
  });
});

router.get("/commissions", (req, res) => {
  const rows = db.prepare(`
    SELECT c.id, c.amount, c.currency, c.status, c.earned_at, c.paid_at,
      r.id AS referral_id, r.customer_name, o.order_code, o.project_title
    FROM commissions c
    JOIN referrals r ON r.id = c.referral_id
    JOIN orders o ON o.id = c.order_id
    WHERE c.agent_id = ?
    ORDER BY c.earned_at DESC
  `).all(req.user.id);
  res.json(rows);
});

module.exports = router;
