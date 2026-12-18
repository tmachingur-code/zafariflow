const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const { logActivity } = require('../utils/audit');
const { logSecurityEvent } = require('../utils/security-audit');
const { sendAccountCreatedEmail } = require('../services/email.service');

const FIXED_COMMISSION = 35;
const CODE_RE = /^ZAF-SELL-\d{3,6}$/;

function codeIsAvailable(code) {
  const assigned = db.prepare(
    'SELECT 1 FROM agent_referral_codes WHERE referral_code=?'
  ).get(code);

  return !assigned;
}
function getNextReferralCode() {
  for (let number = 1; number <= 999999; number++) {
    const code = `ZAF-SELL-${String(number).padStart(3, '0')}`;
    if (codeIsAvailable(code)) return code;
  }
  throw new Error('No referral codes are available.');
}
function normalizeCode(value) {
  if (value == null || String(value).trim() === '') return null;
  const code = String(value).trim().toUpperCase();
  if (!CODE_RE.test(code)) throw Object.assign(new Error('Referral code must use the format ZAF-SELL-001.'), { status: 400 });
  return code;
}
function assignCode(agentId, code, adminId) {
  const existing = db.prepare("SELECT referral_code FROM agent_profiles WHERE user_id=?").get(agentId);
  if (existing?.referral_code === code) return;
  if (!codeIsAvailable(code)) throw Object.assign(new Error('That referral code has already been assigned and is permanently reserved.'), { status: 409 });
  if (existing) {
    db.prepare("UPDATE agent_referral_codes SET status='retired', retired_at=CURRENT_TIMESTAMP WHERE agent_id=? AND status='active'").run(agentId);
    db.prepare('UPDATE agent_profiles SET referral_code=? WHERE user_id=?').run(code, agentId);
  }
  db.prepare(`INSERT INTO agent_referral_codes(agent_id,referral_code,status,assigned_by)
    VALUES(?,?,'active',?)`).run(agentId, code, adminId);
}

router.get('/', (req, res) => {
  const rows = db.prepare(`SELECT u.id,u.name,u.email,u.active,u.created_at,p.referral_code,
    ${FIXED_COMMISSION} AS commission_amount,
    (SELECT COUNT(*) FROM referrals r WHERE r.agent_id=u.id) AS referral_count
    FROM users u JOIN agent_profiles p ON p.user_id=u.id
    WHERE u.role='agent' AND u.archived_at IS NULL ORDER BY u.created_at DESC`).all();
  res.json(rows);
});
router.get('/archived', (req, res) => {
  res.json(db.prepare(`SELECT u.id,u.name,u.email,u.active,u.created_at,u.archived_at,
    p.referral_code,(SELECT COUNT(*) FROM referrals r WHERE r.agent_id=u.id) referral_count
    FROM users u LEFT JOIN agent_profiles p ON p.user_id=u.id
    WHERE u.role='agent' AND u.archived_at IS NOT NULL ORDER BY u.archived_at DESC`).all());
});
router.patch('/:id/restore', (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid agent ID.' });
  }

  const agent = db.prepare(
    "SELECT id,name FROM users WHERE id=? AND role='agent' AND archived_at IS NOT NULL"
  ).get(id);

  if (!agent) {
    return res.status(404).json({ error: 'Archived agent not found.' });
  }

  let restoredCode;

  try {
    db.transaction(() => {
      const profile = db.prepare(
        'SELECT referral_code FROM agent_profiles WHERE user_id=?'
      ).get(id);

      if (!profile) {
        throw new Error('Agent profile not found.');
      }

      restoredCode = getNextReferralCode();

      db.prepare(
        'UPDATE agent_profiles SET referral_code=? WHERE user_id=?'
      ).run(restoredCode, id);

      db.prepare(`
        INSERT INTO agent_referral_codes
          (agent_id, referral_code, status, assigned_by)
        VALUES (?, ?, 'active', ?)
      `).run(id, restoredCode, req.user.id);

      db.prepare(`
        UPDATE users
        SET archived_at=NULL, archived_by=NULL, active=0
        WHERE id=?
      `).run(id);

      logActivity(
        null,
        req.user.id,
        'Agent restored',
        `Agent #${id} (${agent.name}) restored as inactive with new code ${restoredCode}.`
      );

      logSecurityEvent(
        req,
        'agent.restored',
        id,
        'agent',
        id,
        { referral_code: restoredCode }
      );
    })();
  } catch (error) {
    console.error('Agent restoration failed:', error);
    return res.status(500).json({ error: 'Unable to restore agent.' });
  }

  res.json({
    id,
    restored: true,
    active: false,
    referral_code: restoredCode
  });
});

router.get('/:id/referral-codes', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid agent ID.' });
  res.json(db.prepare(`SELECT referral_code,status,assigned_at,retired_at FROM agent_referral_codes
    WHERE agent_id=? ORDER BY assigned_at DESC,id DESC`).all(id));
});

router.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!name || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 200)
    return res.status(400).json({ error: 'Enter a valid name, email and password of at least 12 characters.' });
  let requestedCode;
  try { requestedCode = normalizeCode(req.body?.referral_code); }
  catch (error) { return res.status(error.status || 400).json({ error: error.message }); }
  try {
    const create = db.transaction(() => {
      const code = requestedCode || getNextReferralCode();
      if (!codeIsAvailable(code)) throw Object.assign(new Error('That referral code has already been assigned and is permanently reserved.'), { status: 409 });
      const result = db.prepare(`INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'agent')`)
        .run(name,email,bcrypt.hashSync(password,12));
      const id = Number(result.lastInsertRowid);
      db.prepare('INSERT INTO agent_profiles(user_id,referral_code,commission_rate) VALUES(?,?,?)').run(id,code,FIXED_COMMISSION);
      db.prepare(`INSERT INTO agent_referral_codes(agent_id,referral_code,status,assigned_by) VALUES(?,?,'active',?)`).run(id,code,req.user.id);
      logActivity(null,req.user.id,'Agent account created',`Agent #${id} (${email}) created with referral code ${code}.`);
      logSecurityEvent(req,'agent.created',id,'agent',id,{ referral_code: code });
      return { id,name,email,referral_code:code,commission_amount:FIXED_COMMISSION,currency:'USD' };
    });
    const created = create();
    res.status(201).json(created);
    void sendAccountCreatedEmail(created);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'An account with that email or referral code already exists.' });
    throw error;
  }
});

router.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid agent ID.' });
  const agent = db.prepare(`SELECT u.id,u.name,u.email,u.active,p.referral_code FROM users u
    JOIN agent_profiles p ON p.user_id=u.id WHERE u.id=? AND u.role='agent' AND u.archived_at IS NULL`).get(id);
  if (!agent) return res.status(404).json({ error: 'Agent not found.' });
  const hasName = Object.hasOwn(req.body || {}, 'name');
  const hasCode = Object.hasOwn(req.body || {}, 'referral_code');
  const hasActive = Object.hasOwn(req.body || {}, 'active');
  if (!hasName && !hasCode && !hasActive) return res.status(400).json({ error: 'No supported agent changes supplied.' });
  const name = hasName ? String(req.body.name || '').trim() : agent.name;
  if (!name || name.length > 100) return res.status(400).json({ error: 'Enter a valid name.' });
  let newCode;
  try { if (hasCode) newCode = normalizeCode(req.body.referral_code); }
  catch (error) { return res.status(error.status || 400).json({ error: error.message }); }
  if (hasCode && !newCode) return res.status(400).json({ error: 'Referral code cannot be blank.' });
  const active = hasActive ? (req.body.active === true || req.body.active === 1 || req.body.active === '1' ? 1 : 0) : agent.active;
  try {
    db.transaction(() => {
      db.prepare('UPDATE users SET name=?,active=? WHERE id=?').run(name,active,id);
      if (hasCode && newCode !== agent.referral_code) assignCode(id,newCode,req.user.id);
      logActivity(null,req.user.id,'Agent account updated',`Agent #${id} updated; active=${active}.`);
      logSecurityEvent(req,'agent.updated',id,'agent',id,{ name_changed:hasName, referral_code_from:agent.referral_code, referral_code_to:newCode || agent.referral_code, active });
    })();
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'That referral code is already assigned.' });
    throw error;
  }
  res.json({ id,name,active:Boolean(active),referral_code:newCode || agent.referral_code });
});

router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid agent ID.' });
  const agent = db.prepare("SELECT id,name,active FROM users WHERE id=? AND role='agent' AND archived_at IS NULL").get(id);
  if (!agent) return res.status(404).json({ error: 'Agent not found.' });
  db.transaction(() => {
    db.prepare("UPDATE users SET active=0,archived_at=CURRENT_TIMESTAMP,archived_by=? WHERE id=?").run(req.user.id,id);
    db.prepare("UPDATE agent_referral_codes SET status='retired',retired_at=CURRENT_TIMESTAMP WHERE agent_id=? AND status='active'").run(id);
    logActivity(null,req.user.id,'Agent archived',`Agent #${id} (${agent.name}) archived; historical records retained.`);
    logSecurityEvent(req,'agent.archived',id,'agent',id,{});
  })();
  res.json({ id,archived:true,message:'Agent archived. Historical records have been retained.' });
});

module.exports = router;
