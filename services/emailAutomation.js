const crypto = require('crypto');
const nodemailer = require('nodemailer');

const APP_URL = (process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://www.trackphonenow.com').replace(/\/+$/, '');
const UNSUB_SECRET = process.env.EMAIL_UNSUB_SECRET || process.env.SESSION_SECRET || 'tpn-email-unsub-v1-secret';
const DEFAULT_FROM = process.env.SMTP_FROM || process.env.RESEND_FROM || 'TrackPhoneNow <noreply@trackphonenow.com>';
const MAX_ACCOUNT_AGE_DAYS = Number(process.env.EMAIL_REMINDER_MAX_AGE_DAYS || 30);

const REMINDER_STAGES = [
  {
    stage: 1,
    delayMs: 15 * 60 * 1000, // 15 minutes after signup
    subject: 'Complete your TrackPhoneNow activation',
    headline: 'Your account is ready to activate',
    body: 'You created your TrackPhoneNow account, but your plan activation is still incomplete. Activate your access now to unlock live GPS coordinates, carrier lookup, and instant tracking links.',
    ctaText: 'Complete Activation'
  },
  {
    stage: 2,
    delayMs: 24 * 60 * 60 * 1000, // 24 hours after signup
    subject: 'Your TrackPhoneNow session is still pending',
    headline: 'Pick up right where you left off',
    body: 'Your TrackPhoneNow workspace is saved and waiting. Activate your plan in under a minute using Card, Apple Pay, Google Pay, or Crypto to start your first live location session.',
    ctaText: 'Activate Your Plan'
  },
  {
    stage: 3,
    delayMs: 72 * 60 * 60 * 1000, // 72 hours after signup
    subject: 'Final reminder: activate your TrackPhoneNow access',
    headline: 'Your TrackPhoneNow access is waiting',
    body: 'This is a quick final reminder that your TrackPhoneNow account is still on the free tier. Upgrade whenever you are ready for unlimited location requests and real-time map telemetry.',
    ctaText: 'Unlock Full Access'
  }
];

const BLOCKED_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'localhost',
  'tempdomain.com',
  'mailinator.com',
  'invalid'
]);

const BLOCKED_EMAILS = new Set([
  'client@trackphonenow.com',
  'admin@trackphonenow.com',
  'demo@trackphonenow.com'
]);

function isEligibleEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (BLOCKED_EMAILS.has(normalized)) return false;
  const match = normalized.match(/^[^\s@]+@([^\s@]+\.[^\s@]+)$/);
  if (!match) return false;
  const domain = match[1];
  if (BLOCKED_DOMAINS.has(domain) || domain.includes('tempdomain') || domain.endsWith('.test') || domain.endsWith('.local')) {
    return false;
  }
  return true;
}

function getMailTransportStatus() {
  if (process.env.RESEND_API_KEY) {
    return { configured: true, provider: 'resend', from: DEFAULT_FROM };
  }
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    return {
      configured: true,
      provider: 'smtp',
      from: DEFAULT_FROM,
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587)
    };
  }
  return { configured: false, provider: null, from: DEFAULT_FROM };
}

function createUnsubscribeToken(userId, email) {
  const payloadObj = { uid: String(userId), em: String(email).trim().toLowerCase() };
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', UNSUB_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUnsubscribeToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false };
  }
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return { valid: false };

  const expectedSig = crypto.createHmac('sha256', UNSUB_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !parsed.uid) return { valid: false };
    return { valid: true, userId: parsed.uid, email: parsed.em || '' };
  } catch (e) {
    return { valid: false };
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildReminderEmail({ user, stageConfig, unsubscribeUrl }) {
  const firstName = (user.name || '').trim().split(/\s+/)[0] || 'there';
  const checkoutUrl = `${APP_URL}/dashboard.html`;
  const subject = stageConfig.subject;

  const text = [
    `Hi ${firstName},`,
    '',
    stageConfig.body,
    '',
    `${stageConfig.ctaText}: ${checkoutUrl}`,
    '',
    `If you no longer wish to receive these reminders, unsubscribe here: ${unsubscribeUrl}`
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background-color:#0c1524;padding:22px 28px;">
              <span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:-0.02em;">TrackPhone<span style="color:#10b981;">Now</span></span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 28px;">
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#0f172a;font-weight:700;">${escapeHtml(stageConfig.headline)}</h1>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Hi ${escapeHtml(firstName)},</p>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(stageConfig.body)}</p>
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="border-radius:10px;background-color:#10b981;">
                    <a href="${checkoutUrl}" target="_blank" style="display:inline-block;padding:13px 24px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${escapeHtml(stageConfig.ctaText)}</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#64748b;">
              You are receiving this email because you registered an account at TrackPhoneNow.<br>
              <a href="${unsubscribeUrl}" style="color:#475569;text-decoration:underline;">Unsubscribe from payment reminders</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

let cachedSmtpTransporter = null;

function getSmtpTransporter() {
  if (cachedSmtpTransporter) return cachedSmtpTransporter;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  cachedSmtpTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
  return cachedSmtpTransporter;
}

async function sendMail({ to, subject, text, html }) {
  const status = getMailTransportStatus();
  if (!status.configured) {
    throw new Error('Mail transport is not configured');
  }

  if (status.provider === 'resend') {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: status.from,
        to: [to],
        subject,
        text,
        html
      })
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Resend API error (${resp.status}): ${errText}`);
    }
    return await resp.json();
  }

  const transporter = getSmtpTransporter();
  return await transporter.sendMail({
    from: status.from,
    to,
    subject,
    text,
    html
  });
}

function getDueStageForUser(user, nowMs = Date.now()) {
  const createdMs = Date.parse(user.created_at);
  if (Number.isNaN(createdMs)) return null;

  const ageMs = nowMs - createdMs;
  if (ageMs < 0) return null;

  const maxAgeMs = MAX_ACCOUNT_AGE_DAYS * 24 * 60 * 60 * 1000;
  if (ageMs > maxAgeMs) return null;

  const sentSet = new Set(user.sentStages || []);
  // Pick the highest stage whose delay has elapsed; if already sent, nothing due now.
  let highestDue = null;
  for (const s of REMINDER_STAGES) {
    if (ageMs >= s.delayMs) {
      highestDue = s;
    }
  }
  if (!highestDue || sentSet.has(highestDue.stage)) {
    return null;
  }
  return highestDue;
}

let isRunning = false;

async function processPendingEmailReminders(Store, { dryRun = false, limit = 25 } = {}) {
  if (isRunning) {
    return { ok: true, skippedRun: true, reason: 'Already running' };
  }
  isRunning = true;

  try {
    const transport = getMailTransportStatus();
    const candidates = Store.getUnpaidReminderCandidates().filter((u) => isEligibleEmail(u.email));
    const nowMs = Date.now();

    const dueItems = [];
    for (const user of candidates) {
      const dueStage = getDueStageForUser(user, nowMs);
      if (dueStage) {
        dueItems.push({ user, stageConfig: dueStage });
      }
      if (dueItems.length >= limit) break;
    }

    if (!transport.configured && !dryRun) {
      return {
        ok: true,
        configured: false,
        provider: null,
        candidatesChecked: candidates.length,
        dueCount: dueItems.length,
        sent: 0,
        reason: 'Set RESEND_API_KEY or SMTP_HOST/SMTP_USER/SMTP_PASS to enable sending'
      };
    }

    let sent = 0;
    const errors = [];
    const preview = [];

    for (const item of dueItems) {
      const { user, stageConfig } = item;
      const token = createUnsubscribeToken(user.id, user.email);
      const unsubscribeUrl = `${APP_URL}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
      const emailPayload = buildReminderEmail({ user, stageConfig, unsubscribeUrl });

      if (dryRun) {
        preview.push({
          userId: user.id,
          email: user.email,
          stage: stageConfig.stage,
          subject: emailPayload.subject
        });
        continue;
      }

      try {
        await sendMail({
          to: user.email,
          subject: emailPayload.subject,
          text: emailPayload.text,
          html: emailPayload.html
        });
        Store.recordEmailReminder({
          id: `rem_${crypto.randomUUID()}`,
          userId: user.id,
          email: user.email,
          stage: stageConfig.stage,
          sentAt: new Date().toISOString()
        });
        sent += 1;
      } catch (err) {
        errors.push({ userId: user.id, email: user.email, stage: stageConfig.stage, error: err.message });
      }
    }

    return {
      ok: true,
      configured: transport.configured,
      provider: transport.provider,
      dryRun,
      candidatesChecked: candidates.length,
      dueCount: dueItems.length,
      sent,
      errors,
      ...(dryRun ? { preview } : {})
    };
  } finally {
    isRunning = false;
  }
}

function startEmailAutomationScheduler(Store, { intervalMs = 5 * 60 * 1000 } = {}) {
  const initialTimer = setTimeout(() => {
    processPendingEmailReminders(Store).catch((err) => {
      console.error('[EmailAutomation] Initial run error:', err.message);
    });
  }, 30 * 1000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();

  const timer = setInterval(() => {
    processPendingEmailReminders(Store).catch((err) => {
      console.error('[EmailAutomation] Scheduled run error:', err.message);
    });
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  console.log('[EmailAutomation] Follow-up reminder scheduler active (every 5 minutes).');
  return timer;
}

module.exports = {
  REMINDER_STAGES,
  isEligibleEmail,
  getMailTransportStatus,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  getDueStageForUser,
  processPendingEmailReminders,
  startEmailAutomationScheduler
};
