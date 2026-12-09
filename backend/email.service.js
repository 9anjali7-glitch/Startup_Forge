const { createHash } = require('crypto');

function configured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
}

function appBaseUrl() {
  const configuredUrl = String(process.env.APP_BASE_URL || '').trim();
  if (configuredUrl) return configuredUrl.replace(/\/$/, '');
  const firstAllowedOrigin = String(process.env.CORS_ORIGINS || '').split(',')[0].trim();
  return firstAllowedOrigin.replace(/\/$/, '');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

async function sendEmail({ to, subject, text, html, idempotencyKey }) {
  if (!configured()) return { sent: false, reason: 'not_configured' };
  const headers = {
    Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['Idempotency-Key'] = createHash('sha256').update(String(idempotencyKey)).digest('hex');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL,
      to: [to],
      subject,
      text,
      html,
    }),
  });
  if (!response.ok) {
    console.error('Resend email delivery failed with status:', response.status);
    throw new Error('Email delivery failed.');
  }
  return { sent: true };
}

async function sendVerificationEmail({ to, name, token, id }) {
  const baseUrl = appBaseUrl();
  if (!baseUrl) return { sent: false, reason: 'app_url_not_configured' };
  const verifyUrl = `${baseUrl}/?verifyEmail=${encodeURIComponent(token)}`;
  const safeName = escapeHtml(name);
  return sendEmail({
    to,
    subject: 'Verify your StartupForge email',
    text: `Hi ${name},\n\nVerify your email address to finish claiming your StartupForge profile: ${verifyUrl}\n\nIf you did not create this account, you can ignore this email.`,
    html: `<p>Hi ${safeName},</p><p>Verify your email address to finish claiming your StartupForge profile.</p><p><a href="${escapeHtml(verifyUrl)}">Verify email address</a></p><p>If you did not create this account, you can ignore this email.</p>`,
    idempotencyKey: `verify:${id}:${token}`,
  });
}

async function notifyNewMessage(pool, { recipientUserId, senderName, connectionId }) {
  if (!configured()) return { sent: false, reason: 'not_configured' };
  const accountResult = await pool.query(`
    SELECT id, email, name
    FROM auth_accounts
    WHERE user_id = $1 AND email_verified_at IS NOT NULL AND email_notifications = TRUE
  `, [String(recipientUserId)]);
  const account = accountResult.rows[0];
  if (!account) return { sent: false, reason: 'notifications_disabled_or_unverified' };

  const windowResult = await pool.query(`
    INSERT INTO email_notification_windows (account_id, notification_type, context_id, last_sent_at)
    VALUES ($1, 'new_message', $2, NOW())
    ON CONFLICT (account_id, notification_type, context_id) DO UPDATE
      SET last_sent_at = NOW()
      WHERE email_notification_windows.last_sent_at < NOW() - INTERVAL '5 minutes'
    RETURNING account_id
  `, [account.id, String(connectionId)]);
  if (!windowResult.rows.length) return { sent: false, reason: 'recent_notification_sent' };

  const safeName = escapeHtml(senderName);
  try {
    return await sendEmail({
      to: account.email,
      subject: `${senderName} sent you a StartupForge message`,
      text: `Hi ${account.name},\n\n${senderName} sent you a new message on StartupForge. Sign in to your inbox to read and reply.\n\n${appBaseUrl()}`,
      html: `<p>Hi ${escapeHtml(account.name)},</p><p><strong>${safeName}</strong> sent you a new message on StartupForge.</p><p>Sign in to your <a href="${escapeHtml(appBaseUrl())}">StartupForge inbox</a> to read and reply.</p>`,
      idempotencyKey: `message:${account.id}:${connectionId}:${Math.floor(Date.now() / 300000)}`,
    });
  } catch (error) {
    await pool.query(`DELETE FROM email_notification_windows WHERE account_id = $1 AND notification_type = 'new_message' AND context_id = $2`, [account.id, String(connectionId)]).catch(() => {});
    throw error;
  }
}

module.exports = { appBaseUrl, configured, notifyNewMessage, sendEmail, sendVerificationEmail };

