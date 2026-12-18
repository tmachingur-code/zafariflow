const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../db');
const { generateSecret, verifyToken, encryptSecret, decryptSecret, provisioningUri } = require('../security/totp');
const { sendLoginNotificationEmail } = require('../services/email.service');
const { logSecurityEvent } = require('../utils/security-audit');

function safeUser(user) {
  const { password_hash, totp_secret_encrypted, ...safe } = user;
  return safe;
}
function completeLogin(req, res, user, next, extra = {}) {
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.user = { id: user.id, twoFactorVerified: user.role === 'admin' };
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      logSecurityEvent(req, 'auth.login.success', user.id, 'user', user.id, { role: user.role });
      res.json({ user: safeUser(user), csrfToken: req.session.csrfToken, ...extra });
      void sendLoginNotificationEmail(user, { ip: req.ip, userAgent: req.get('user-agent') });
    });
  });
}
function makeBackupCodes() {
  return Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').toUpperCase());
}

router.post('/login', async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password || email.length > 254 || password.length > 200)
      return res.status(400).json({ error: 'Enter a valid email address and password.' });
    const user = db.prepare(`SELECT id,name,email,password_hash,role,active,profile_image,bio,
      totp_enabled,totp_secret_encrypted,archived_at FROM users WHERE email=? COLLATE NOCASE`).get(email);
    const valid = user && user.active && !user.archived_at && await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      logSecurityEvent(req, 'auth.login.failed', user?.id || null, 'user', user?.id || null, { reason: 'invalid_credentials' });
      return res.status(401).json({ error: 'The email or password is incorrect.' });
    }
    if (user.role === 'admin') {
      req.session.regenerate(error => {
        if (error) return next(error);
        req.session.pendingAdminId = user.id;
        req.session.pendingAdminMode = user.totp_enabled ? 'verify' : 'setup';
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
        req.session.save(saveError => {
          if (saveError) return next(saveError);
          res.json({ twoFactorRequired: true, setupRequired: !user.totp_enabled, csrfToken: req.session.csrfToken });
        });
      });
      return;
    }
    completeLogin(req, res, user, next);
  } catch (error) { next(error); }
});

router.post('/2fa/setup', (req, res) => {
  const id = req.session.pendingAdminId;
  if (!id || req.session.pendingAdminMode !== 'setup') {
    return res.status(401).json({ error: 'Please sign in again.' });
  }
  const user = db.prepare("SELECT id,email,role,totp_enabled FROM users WHERE id=? AND role='admin' AND active=1").get(id);
  if (!user) return res.status(403).json({ error: 'Administrator account required.' });
  if (user.totp_enabled) return res.status(409).json({ error: 'Two-factor authentication is already enabled.' });
  const secret = generateSecret();
  req.session.pendingTotpSecret = secret;
  res.json({ secret, otpauth_url: provisioningUri(secret, user.email), instructions: 'Add this key manually in your authenticator app, then enter its current six-digit code.' });
});

router.post('/2fa/confirm', async (req, res, next) => {
  try {
    const id = req.session.pendingAdminId;
    const secret = req.session.pendingTotpSecret;

    if (
      !id ||
      req.session.pendingAdminMode !== 'setup' ||
      !secret
    ) {
      return res.status(400).json({ error: 'Start two-factor setup again.' });
    }
    if (!verifyToken(secret, req.body?.token)) return res.status(400).json({ error: 'The verification code is incorrect. Try again.' });
    const user = db.prepare("SELECT id,name,email,role,active,password_hash,profile_image,bio FROM users WHERE id=? AND role='admin' AND active=1").get(id);
    if (!user) return res.status(403).json({ error: 'Administrator account required.' });
    const backupCodes = makeBackupCodes();
    const save = db.transaction(() => {
      db.prepare('UPDATE users SET totp_secret_encrypted=?,totp_enabled=1,totp_confirmed_at=CURRENT_TIMESTAMP,two_factor_required=1 WHERE id=?').run(encryptSecret(secret),id);
      db.prepare('DELETE FROM user_backup_codes WHERE user_id=?').run(id);
      const insert = db.prepare('INSERT INTO user_backup_codes(user_id,code_hash) VALUES(?,?)');
      for (const code of backupCodes) insert.run(id,bcrypt.hashSync(code,10));
      logSecurityEvent(req,'auth.2fa.enabled',id,'user',id,{});
    });
    save();
    delete req.session.pendingAdminId; delete req.session.pendingAdminMode; delete req.session.pendingTotpSecret;
    completeLogin(req,res,user,next,{ twoFactorEnabled: true, backupCodes });
  } catch (error) { next(error); }
});

router.post('/2fa/verify', async (req, res, next) => {
  try {
    const id = req.session.pendingAdminId;
    if (!id || req.session.pendingAdminMode !== 'verify') return res.status(401).json({ error: 'Please sign in again.' });
    const user = db.prepare("SELECT id,name,email,password_hash,role,active,profile_image,bio,totp_secret_encrypted FROM users WHERE id=? AND role='admin' AND active=1 AND totp_enabled=1").get(id);
    if (!user) return res.status(403).json({ error: 'Administrator account is not configured for two-factor authentication.' });
    const supplied = String(req.body?.token || '').trim();
    let valid = false;
    if (/^\d{6}$/.test(supplied)) valid = verifyToken(decryptSecret(user.totp_secret_encrypted), supplied);
    if (!valid && /^[A-F0-9]{10}$/i.test(supplied)) {
      const unused = db.prepare('SELECT id,code_hash FROM user_backup_codes WHERE user_id=? AND used_at IS NULL').all(id);
      for (const row of unused) if (await bcrypt.compare(supplied.toUpperCase(),row.code_hash)) {
        db.prepare('UPDATE user_backup_codes SET used_at=CURRENT_TIMESTAMP WHERE id=? AND used_at IS NULL').run(row.id);
        valid = true; logSecurityEvent(req,'auth.2fa.backup_code_used',id,'user',id,{}); break;
      }
    }
    if (!valid) {
      logSecurityEvent(req,'auth.2fa.failed',id,'user',id,{});
      return res.status(401).json({ error: 'The authenticator or backup code is invalid.' });
    }
    delete req.session.pendingAdminId; delete req.session.pendingAdminMode;
    completeLogin(req,res,user,next);
  } catch (error) { next(error); }
});

router.post('/logout', (req, res, next) => {
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('zafariflow.sid');
    res.json({ message: 'Signed out.' });
  });
});
module.exports = router;
