const db = require('../db');
let transporter;
function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  const nodemailer = require('nodemailer');
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || 'false') === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    requireTLS: Number(process.env.SMTP_PORT || 587) === 587
  });
  return transporter;
}
async function sendTracked(type, recipient, subject, text, html) {
  const insert = db.prepare(`INSERT INTO email_notifications(type,recipient,status,attempt_count,created_at) VALUES(?,?,'pending',0,CURRENT_TIMESTAMP)`);
  const id = Number(insert.run(type, recipient).lastInsertRowid);
  try {
    const mailer = getTransporter();
    if (!mailer) throw new Error('SMTP is not configured.');
    const info = await mailer.sendMail({
      from: process.env.EMAIL_FROM || process.env.SMTP_USER,
      to: recipient, subject, text, html
    });
    db.prepare(`UPDATE email_notifications SET status='sent',attempt_count=1,provider_message_id=?,sent_at=CURRENT_TIMESTAMP WHERE id=?`).run(info.messageId || null, id);
    return { sent: true };
  } catch (error) {
    db.prepare(`UPDATE email_notifications SET status='failed',attempt_count=1,error_message=? WHERE id=?`).run(String(error.message).slice(0,500), id);
    console.error(`[email:${type}] Delivery failed:`, error.message);
    return { sent: false };
  }
}
async function sendAccountCreatedEmail(user) {
  const base = process.env.APP_BASE_URL || 'https://zafari.tech';
  return sendTracked('account_created', user.email, 'Your ZafariFlow account has been created',
    `Hello ${user.name},\n\nYour ZafariFlow account has been created. You can sign in at ${base}.\n\nIf you did not expect this account, contact ZafariTech.`,
    `<p>Hello ${escapeHtml(user.name)},</p><p>Your ZafariFlow account has been created.</p><p><a href="${base}">Sign in to ZafariFlow</a></p><p>If you did not expect this account, contact ZafariTech.</p>`);
}
async function sendLoginNotificationEmail(user, context = {}) {
  const when = new Date().toISOString();
  return sendTracked('successful_login', user.email, 'New sign-in to your ZafariFlow account',
    `Hello ${user.name},\n\nA successful sign-in to your ZafariFlow account was recorded at ${when}.\nBrowser: ${context.userAgent || 'Not available'}\nIP: ${context.ip || 'Not available'}\n\nIf this was not you, change your password and contact an administrator.`,
    `<p>Hello ${escapeHtml(user.name)},</p><p>A successful sign-in to your ZafariFlow account was recorded at ${escapeHtml(when)}.</p><p>If this was not you, change your password and contact an administrator.</p>`);
}
async function sendDeveloperAssignmentEmail(developer, order) {
  if (!developer || !developer.email || !order) return { sent: false };
  const base = String(process.env.APP_BASE_URL || 'https://zafari.tech').replace(/\/$/, '');
  const signInUrl = `${base}/`;
  const title = String(order.project_title || 'New project');
  const description = String(order.description || 'No description provided.');
  const priority = String(order.priority || 'normal').replaceAll('_', ' ');
  const deadline = order.deadline ? String(order.deadline) : 'Not specified';
  const orderCode = String(order.order_code || `#${order.id || ''}`);
  const subject = `New project assigned to you: ${orderCode}`;
  const text = `Hello ${developer.name || 'there'},\n\nA project has been assigned to you in ZafariFlow.\n\nProject: ${title}\nReference: ${orderCode}\nDescription: ${description}\nPriority: ${priority}\nDeadline: ${deadline}\n\nSign in to ZafariFlow: ${signInUrl}\n\nPlease sign in to review the project and submit progress updates.`;
  const html = `<p>Hello ${escapeHtml(developer.name || 'there')},</p><p>A project has been assigned to you in ZafariFlow.</p><ul><li><strong>Project:</strong> ${escapeHtml(title)}</li><li><strong>Reference:</strong> ${escapeHtml(orderCode)}</li><li><strong>Description:</strong> ${escapeHtml(description)}</li><li><strong>Priority:</strong> ${escapeHtml(priority)}</li><li><strong>Deadline:</strong> ${escapeHtml(deadline)}</li></ul><p><a href="${escapeHtml(signInUrl)}">Sign in to ZafariFlow</a> to review the project and submit progress updates.</p>`;
  return sendTracked('developer_assignment', developer.email, subject, text, html);
}
function escapeHtml(value) { return String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
module.exports = { sendAccountCreatedEmail, sendLoginNotificationEmail, sendDeveloperAssignmentEmail };
