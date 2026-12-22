import { Router } from 'express';
import {
  normalizeEmail,
  resubscribeEmail,
  unsubscribeEmail,
  unsubscribeToken,
  verifyUnsubscribeToken,
} from '../services/email-preferences.js';

const router = Router();

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function maskEmail(email) {
  const [name, domain] = normalizeEmail(email).split('@');
  if (!domain) return email;
  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${'*'.repeat(Math.max(1, name.length - visible.length))}@${domain}`;
}

function page({ title, heading, body, tone = 'ok' }) {
  const accent = tone === 'error' ? '#b3261e' : '#b4552f';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} — Earnify</title>
</head>
<body style="margin:0;padding:0;background:#f6f2ea;font-family:Arial,Helvetica,sans-serif;color:#2b2620;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f6f2ea;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#fffdf9;border:1px solid #e8dfd1;border-radius:16px;">
        <tr>
          <td style="padding:28px 30px 32px;font-family:Arial,Helvetica,sans-serif;color:#2b2620;">
            <div style="font-size:20px;font-weight:700;color:${accent};letter-spacing:-0.3px;margin-bottom:18px;">Earnify</div>
            <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;">${esc(heading)}</h1>
            ${body}
            <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #eee6d9;font-size:11px;line-height:1.6;color:#9a8d7c;">
              Earnify · <a href="https://earnify.dpdns.org" style="color:${accent};text-decoration:none;">earnify.dpdns.org</a>
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function resubscribeForm(email, token) {
  return `<form method="post" action="/api/email/resubscribe?token=${encodeURIComponent(token)}" style="margin:18px 0 0;">
    <input type="hidden" name="token" value="${esc(token)}">
    <button type="submit" style="border:0;border-radius:999px;background:#b4552f;color:#fff;font-size:14px;font-weight:700;padding:11px 22px;cursor:pointer;">Resubscribe to marketing emails</button>
  </form>`;
}

function send(res, status, html) {
  res.status(status).setHeader('Cache-Control', 'no-store');
  res.type('html').send(html);
}

function handleUnsubscribe(req, res) {
  const token = String(req.query.token || req.body?.token || '');
  const email = verifyUnsubscribeToken(token);
  if (!email) {
    return send(res, 400, page({
      title: 'Invalid link',
      heading: 'This unsubscribe link is invalid',
      tone: 'error',
      body: '<p style="margin:0;font-size:14px;line-height:1.6;color:#4a4137;">Please use the link from an Earnify email, or contact support if the problem continues.</p>',
    }));
  }
  return Promise.resolve(unsubscribeEmail(email))
    .then(() => send(res, 200, page({
      title: 'Unsubscribed',
      heading: 'You are unsubscribed',
      body: `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#4a4137;"><strong>${esc(maskEmail(email))}</strong> will no longer receive marketing or promotional emails from Earnify.</p>
        <p style="margin:0;font-size:13px;line-height:1.6;color:#7a6f60;">Security and account emails such as OTP verification codes will still be sent so you can sign in safely.</p>
        ${resubscribeForm(email, unsubscribeToken(email))}`,
    })))
    .catch(() => send(res, 500, page({
      title: 'Something went wrong',
      heading: 'Could not update your preference',
      tone: 'error',
      body: '<p style="margin:0;font-size:14px;line-height:1.6;color:#4a4137;">Please try the link again in a moment.</p>',
    })));
}

function handleResubscribe(req, res) {
  const token = String(req.query.token || req.body?.token || '');
  const email = verifyUnsubscribeToken(token);
  if (!email) {
    return send(res, 400, page({
      title: 'Invalid link',
      heading: 'This link is invalid',
      tone: 'error',
      body: '<p style="margin:0;font-size:14px;line-height:1.6;color:#4a4137;">Please use the link from an Earnify email.</p>',
    }));
  }
  return Promise.resolve(resubscribeEmail(email))
    .then(() => send(res, 200, page({
      title: 'Resubscribed',
      heading: 'You are resubscribed',
      body: `<p style="margin:0;font-size:14px;line-height:1.6;color:#4a4137;"><strong>${esc(maskEmail(email))}</strong> will receive marketing and promotional emails from Earnify again. You can unsubscribe at any time from any marketing email.</p>`,
    })))
    .catch(() => send(res, 500, page({
      title: 'Something went wrong',
      heading: 'Could not update your preference',
      tone: 'error',
      body: '<p style="margin:0;font-size:14px;line-height:1.6;color:#4a4137;">Please try again in a moment.</p>',
    })));
}

router.get('/email/unsubscribe', handleUnsubscribe);
router.post('/email/unsubscribe', handleUnsubscribe);
router.get('/email/resubscribe', handleResubscribe);
router.post('/email/resubscribe', handleResubscribe);

export default router;
