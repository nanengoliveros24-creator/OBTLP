/*
  Outbound email: sign-in verification codes (email OTP / MFA) and short
  account notices.

  Sends through HTTPS email APIs instead of SMTP (Render's free instances
  can't reliably make outbound SMTP connections).

  Two services, so one outage doesn't lock everyone out:
    1. Brevo   (main)    — tried twice if the first try fails for a
                           temporary reason (server error, rate limit,
                           network problem).
    2. Mailjet (backup)  — used only when Brevo fails and it is set up.
  If both fail, sign-in still has backup codes (see server.js).

  Configuration (environment variables — set them in Render's dashboard,
  never commit them):
    BREVO_API_KEY       API key from Brevo → SMTP & API → API Keys
    MAIL_FROM           the sender address (verified in Brevo, and in
                        Mailjet if you use it)
    MAIL_FROM_NAME      optional display name (default "OBTLP Generator System")
    MAILJET_API_KEY     optional backup service: Mailjet → Account settings
    MAILJET_SECRET_KEY    → API Key Management (both values)

  Local development without email:
    MFA_DEV_LOG=1   print the code in the server console instead of emailing
                    it (never set this on Render)
*/

// The URLs can be pointed elsewhere only for tests.
const BREVO_URL = process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email';
const MAILJET_URL = process.env.MAILJET_API_URL || 'https://api.mailjet.com/v3.1/send';
const RETRY_DELAY_MS = Number(process.env.MAIL_RETRY_DELAY_MS || 1500);

function brevoConfigured() {
  return !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);
}

function mailjetConfigured() {
  return !!(process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY && process.env.MAIL_FROM);
}

// At least one email service is set up.
function configured() {
  return brevoConfigured() || mailjetConfigured();
}

function devLogMode() {
  return process.env.MFA_DEV_LOG === '1';
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function otpEmail(name, code, minutes) {
  const subject = `${code} is your OBTLP sign-in code`;
  const text = [
    `Hi ${name || ''},`,
    '',
    `Your OBTLP Generator System verification code is: ${code}`,
    '',
    `It expires in ${minutes} minutes. If you did not try to sign in, you can ignore this email and consider changing your password.`,
    '',
    'Pamantasan ng Cabuyao (University of Cabuyao)'
  ].join('\n');
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1b2a22;">
      <p style="margin:0 0 4px;font-size:13px;color:#5b6b62;">Pamantasan ng Cabuyao · OBTLP Generator System</p>
      <h2 style="margin:0 0 16px;font-size:20px;">Your sign-in code</h2>
      <p style="margin:0 0 12px;">Hi ${escapeHtml(name || '')},</p>
      <p style="margin:0 0 16px;">Use this code to finish signing in:</p>
      <p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:0 0 16px;padding:12px 16px;background:#eef5f0;border-radius:8px;text-align:center;">${escapeHtml(code)}</p>
      <p style="margin:0 0 8px;font-size:13px;color:#5b6b62;">This code expires in ${minutes} minutes and can only be used once.</p>
      <p style="margin:0;font-size:13px;color:#5b6b62;">If you didn't try to sign in, ignore this email and consider changing your password.</p>
    </div>`;
  return { subject, text, html };
}

// Short security notices (account removed, password reset by an admin).
function noticeEmail(name, subject, lines) {
  const text = [`Hi ${name || ''},`, '', ...lines, '', 'Pamantasan ng Cabuyao (University of Cabuyao)'].join('\n');
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1b2a22;">
      <p style="margin:0 0 4px;font-size:13px;color:#5b6b62;">Pamantasan ng Cabuyao · OBTLP Generator System</p>
      <h2 style="margin:0 0 16px;font-size:20px;">${escapeHtml(subject)}</h2>
      <p style="margin:0 0 12px;">Hi ${escapeHtml(name || '')},</p>
      ${lines.map((l) => `<p style="margin:0 0 12px;">${escapeHtml(l)}</p>`).join('')}
    </div>`;
  return { subject, text, html };
}


function senderName() {
  return process.env.MAIL_FROM_NAME || 'OBTLP Generator System';
}

// Each service returns the fetch Response; ok / status decide what's next.
const PROVIDERS = [
  {
    name: 'Brevo',
    ready: brevoConfigured,
    send: (to, name, { subject, text, html }) => fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: process.env.MAIL_FROM, name: senderName() },
        to: [{ email: to, name: name || to }],
        subject,
        textContent: text,
        htmlContent: html
      })
    })
  },
  {
    name: 'Mailjet',
    ready: mailjetConfigured,
    send: (to, name, { subject, text, html }) => fetch(MAILJET_URL, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_SECRET_KEY}`).toString('base64')}`,
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify({
        Messages: [{
          From: { Email: process.env.MAIL_FROM, Name: senderName() },
          To: [{ Email: to, Name: name || to }],
          Subject: subject,
          TextPart: text,
          HTMLPart: html
        }]
      })
    })
  }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Worth one more try with the same service: its server or the network
// had a moment. A 4xx (bad key, unverified sender) won't fix itself.
const temporary = (status) => status === 0 || status === 429 || status >= 500;

async function attempt(provider, to, name, content) {
  try {
    const res = await provider.send(to, name, content);
    if (res.ok) return { ok: true };
    let detail = '';
    try { detail = await res.text(); } catch (e) { /* ignore */ }
    console.error(`[mailer] ${provider.name} rejected the email (${res.status}): ${detail}`);
    return { ok: false, status: res.status };
  } catch (err) {
    console.error(`[mailer] ${provider.name} could not be reached: ${err && err.message ? err.message : err}`);
    return { ok: false, status: 0 };
  }
}

// Tries Brevo (twice on a temporary failure), then Mailjet. Throws a 502
// only when every configured service failed.
async function deliver(to, name, content, failMessage) {
  const ready = PROVIDERS.filter((p) => p.ready());
  for (const provider of ready) {
    let r = await attempt(provider, to, name, content);
    if (!r.ok && temporary(r.status)) {
      await sleep(RETRY_DELAY_MS);
      r = await attempt(provider, to, name, content);
    }
    if (r.ok) {
      if (provider !== ready[0]) console.warn(`[mailer] sent through the backup service (${provider.name})`);
      return;
    }
  }
  throw { status: 502, message: failMessage };
}

async function sendNoticeEmail(to, name, subject, lines) {
  if (configured()) {
    return deliver(to, name, noticeEmail(name, subject, lines), 'We could not send the email right now. Please try again in a moment.');
  }
  if (devLogMode()) {
    console.log(`[mailer] (MFA_DEV_LOG) notice to ${to}: ${subject}`);
  }
}

async function sendOtpEmail(to, name, code, minutes) {
  if (configured()) {
    return deliver(to, name, otpEmail(name, code, minutes), 'We could not send the verification email right now. Please try again in a moment.');
  }
  if (devLogMode()) {
    console.log(`[mailer] (MFA_DEV_LOG) sign-in code for ${to}: ${code}`);
    return;
  }
  throw { status: 503, message: 'Email delivery is not configured on the server.' };
}

module.exports = { sendOtpEmail, sendNoticeEmail, configured, brevoConfigured, mailjetConfigured, devLogMode, PROVIDERS };
