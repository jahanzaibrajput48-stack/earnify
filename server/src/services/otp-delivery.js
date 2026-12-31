import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { ApiError } from '../utils.js';
import { firebaseEnabled } from './firebase.js';
import { unsubscribeUrl } from './email-preferences.js';

let transporter = null;

function smtpReady() {
  return Boolean(config.smtp.host && config.smtp.user && config.smtp.pass && config.smtp.from);
}

function brevoReady() {
  return Boolean(config.brevo.apiKey && config.brevo.from);
}

function emailReady() {
  return smtpReady() || brevoReady();
}

function smsReady() {
  return Boolean(config.twilio.sid && config.twilio.token && config.twilio.from);
}

export function deliveryReady() {
  return { email: emailReady(), sms: smsReady(), firebase: firebaseEnabled() };
}

export function mobileProvider() {
  if (config.otpDevMode) return 'dev';
  // Server-side SMS first: no browser captcha, one request round-trip.
  // Firebase phone auth stays as the client-side fallback when Twilio send fails.
  if (smsReady()) return 'twilio';
  if (firebaseEnabled()) return 'firebase';
  return 'none';
}

export function assertDeliveryConfigured(channels = ['mobile', 'email']) {
  if (config.otpDevMode) return;
  const list = Array.isArray(channels) ? channels : [channels];
  if (list.includes('email') && !emailReady()) {
    throw new ApiError(
      503,
      'OTP_DELIVERY_UNCONFIGURED',
      'Real OTP delivery needs SMTP_* or BREVO_API_KEY in server/.env, or set OTP_DEV_MODE=true.',
    );
  }
  if (list.includes('mobile') && mobileProvider() === 'none') {
    throw new ApiError(
      503,
      'OTP_DELIVERY_UNCONFIGURED',
      'Mobile verification needs TWILIO_* or Firebase (FIREBASE_* + service account) in server/.env.',
    );
  }
}

function mailer() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
      pool: true,
      maxConnections: 2,
      maxMessages: 50,
      connectionTimeout: 10000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
    });
  }
  return transporter;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function senderFrom() {
  const raw = String(config.smtp.from || '').trim();
  if (raw.includes('<')) return raw;
  const name = String(config.smtp.fromName || 'Earnify').replace(/[\r\n"<>]/g, '').trim() || 'Earnify';
  return `"${name}" <${raw}>`;
}

const OTP_COPY = {
  default: {
    heading: 'Verify your email',
    intro: 'Use this code to verify your email on Earnify.',
    subject: (code) => `Earnify verification code: ${code}`,
    preheader: (code) => `Your Earnify verification code is ${code}. It expires in 10 minutes.`,
  },
  admin: {
    heading: 'Confirm it’s you',
    intro: 'Use this code to confirm it’s you and open the Earnify admin console.',
    subject: (code) => `Earnify admin verification code: ${code}`,
    preheader: (code) => `Your Earnify admin verification code is ${code}. It expires in 10 minutes.`,
  },
  reset: {
    heading: 'Reset your password',
    intro: 'Use this code to set a new password for your Earnify account.',
    subject: (code) => `Earnify password reset code: ${code}`,
    preheader: (code) => `Your Earnify password reset code is ${code}. It expires in 10 minutes.`,
  },
};

export function buildOtpEmail({ code, displayName, purpose = 'default', unsubscribeUrl: optOutUrl = '' }) {
  const copy = OTP_COPY[purpose] || OTP_COPY.default;
  const safeOptOut = (() => {
    const raw = String(optOutUrl || '').trim();
    return /^https?:\/\//i.test(raw) ? escapeHtml(raw) : '';
  })();
  const safeCode = escapeHtml(String(code));
  const rawName = String(displayName || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
  const greeting = rawName ? `Hi ${escapeHtml(rawName)},` : 'Hi there,';
  const plainGreeting = rawName ? `Hi ${rawName},` : 'Hi there,';
  const subject = copy.subject(code);
  const preheader = copy.preheader(code);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f6f2ea;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-family:Arial,sans-serif;color:#f6f2ea;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f2ea;">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background-color:#fffdf9;border:1px solid #e8dfd1;border-radius:16px;">
        <tr>
          <td style="padding:28px 32px 0 32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:700;color:#b4552f;letter-spacing:-0.3px;">Earnify</td>
                <td align="right" style="font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#7a6f60;">Account security</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 32px 32px;font-family:Arial,Helvetica,sans-serif;color:#2b2620;">
            <h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;font-weight:700;color:#2b2620;">${escapeHtml(copy.heading)}</h1>
            <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#4a4137;">${greeting} ${escapeHtml(copy.intro)}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f2ea;border:1px solid #e8dfd1;border-radius:12px;">
              <tr>
                <td align="center" style="padding:22px 12px 22px 22px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:36px;line-height:1.1;font-weight:700;letter-spacing:10px;color:#2b2620;">${safeCode}</td>
              </tr>
            </table>
            <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#7a6f60;">Enter this code on Earnify. It expires in <strong style="color:#2b2620;">10 minutes</strong>.</p>
            <div style="margin:24px 0 0;padding:14px 16px;background-color:#fbf1e8;border-radius:10px;font-size:12px;line-height:1.6;color:#6b5b4c;">
              If you didn’t request this code, you can safely ignore this email. Never share this code with anyone — Earnify will never ask for it.
            </div>
            <p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #eee6d9;font-size:11px;line-height:1.6;color:#9a8d7c;">
              This is an automated message from Earnify. Please do not reply.<br>
              <a href="https://earnify.dpdns.org" style="color:#b4552f;text-decoration:none;">earnify.dpdns.org</a>
              ${safeOptOut ? `<br>To stop marketing emails, <a href="${safeOptOut}" style="color:#b4552f;text-decoration:underline;">unsubscribe here</a>. Security/OTP emails will still be sent.` : ''}
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  const text = [
    'Earnify — Account security',
    '',
    copy.heading,
    '',
    `Hi${rawName ? ` ${rawName}` : ' there'},`,
    '',
    copy.intro,
    '',
    `    ${code}`,
    '',
    'Enter this code on Earnify. It expires in 10 minutes.',
    '',
    'If you didn’t request this code, you can safely ignore this email. Never share this code with anyone — Earnify will never ask for it.',
    '',
    'This is an automated message from Earnify. Please do not reply.',
    'earnify.dpdns.org',
    ...(safeOptOut
      ? [`Marketing emails unsubscribe: ${String(optOutUrl).trim()}`, 'Security/OTP emails are still sent after unsubscribing.']
      : []),
  ].join('\n');

  return { subject, html, text };
}

async function sendEmail({ to, code, displayName, purpose }) {
  const optOutUrl = unsubscribeUrl(to);
  const mail = buildOtpEmail({ code, displayName, purpose, unsubscribeUrl: optOutUrl });
  if (brevoReady()) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': config.brevo.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: config.brevo.fromName, email: config.brevo.from },
        to: [{ email: to }],
        subject: mail.subject,
        htmlContent: mail.html,
        textContent: mail.text,
        headers: {
          'List-Unsubscribe': `<${optOutUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Brevo ${response.status}: ${detail.slice(0, 200)}`);
    }
    return;
  }
  await mailer().sendMail({
    from: senderFrom(),
    to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    headers: {
      'Auto-Submitted': 'auto-generated',
      'X-Auto-Response-Suppress': 'All',
      'List-Unsubscribe': `<${optOutUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
}

async function sendSms({ to, code }) {
  const body = new URLSearchParams({
    To: to,
    From: config.twilio.from,
    Body: `Earnify verification code: ${code}. Expires in 10 minutes.`,
  });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${config.twilio.sid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.twilio.sid}:${config.twilio.token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(12000),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Twilio ${response.status}: ${detail.slice(0, 200)}`);
  }
}

export async function deliverOtp({ channel, destination, code, displayName, purpose }) {
  if (config.otpDevMode) return { channel, status: 'dev' };
  if (channel === 'mobile' && mobileProvider() === 'firebase') {
    throw new ApiError(409, 'FIREBASE_REQUIRED', 'Mobile codes are sent by the app through Firebase.');
  }
  try {
    if (channel === 'email') await sendEmail({ to: destination, code, displayName, purpose });
    else await sendSms({ to: destination, code });
    return { channel, status: 'sent' };
  } catch (error) {
    console.warn(`[otp] ${channel} delivery failed:`, error.message);
    throw new ApiError(502, 'OTP_SEND_FAILED', 'Could not deliver the verification code. Please try again.');
  }
}
