'use strict';
const { MailError } = require('./errors');

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COPY = {
  register: { subject: 'Verify your email', lead: 'Use this code to finish creating your account.' },
  reset: { subject: 'Reset your password', lead: 'Use this code to reset your password.' },
  email: { subject: 'Confirm your new email', lead: 'Use this code to confirm your new email address.' },
};

function otpHtml({ name, code, lead }) {
  return `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #ddd5c3;border-radius:12px">
<h2 style="margin:0 0 12px;color:#0f3d33">Campus Lost &amp; Found</h2>
<p>Hi ${escapeHtml(name)},</p><p>${lead}</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:bold;background:#f5f1e8;padding:12px;text-align:center;border-radius:8px">${code}</p>
<p style="color:#5d6b65;font-size:13px">This code expires in 10 minutes. If you did not ask for it, you can ignore this email.</p></div>`;
}

// Sends email through Brevo's HTTP API (SMTP ports are often blocked on free hosts).
function createMailer({ apiKey, senderEmail, senderName = 'Campus Lost & Found', production = false, fetchImpl = fetch }) {
  async function send({ to, toName, subject, html }) {
    if (!apiKey) {
      if (production) throw new MailError('BREVO_API_KEY is not set.');
      return false;
    }
    let response;
    try {
      response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: senderName, email: senderEmail }, to: [{ email: to, name: toName }], subject, htmlContent: html }),
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      throw new MailError(`Could not reach Brevo: ${error.message}`);
    }
    if (!response.ok) {
      throw new MailError(`Brevo refused the email (HTTP ${response.status}): ${(await response.text()).slice(0, 300)}`);
    }
    return true;
  }

  async function sendOtp({ to, name, code, purpose }) {
    const copy = COPY[purpose];
    const sent = await send({ to, toName: name, subject: `${code} is your Lost & Found code · ${copy.subject}`, html: otpHtml({ name, code, lead: copy.lead }) });
    // Local development without a Brevo key: show the code in the terminal instead.
    if (!sent) console.log(`[dev] No BREVO_API_KEY set. Code for ${to}: ${code}`);
  }

  async function sendMatch({ to, name, mine, other, appUrl }) {
    const verb = other.type === 'found' ? 'was found' : 'is being looked for';
    const link = appUrl ? `<p><a href="${escapeHtml(appUrl)}">Open Campus Lost &amp; Found</a> to see the details and get in touch.</p>` : '<p>Log in to Campus Lost &amp; Found to see the details and get in touch.</p>';
    const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #ddd5c3;border-radius:12px">
<h2 style="margin:0 0 12px;color:#0f3d33">Campus Lost &amp; Found</h2>
<p>Hi ${escapeHtml(name)},</p>
<p>A new post may match your ${mine.type} item <strong>${escapeHtml(mine.title)}</strong>:</p>
<ul><li><strong>${escapeHtml(other.title)}</strong> (${verb})</li><li>Where: ${escapeHtml(other.location)}</li><li>Date: ${escapeHtml(other.date)}</li></ul>
${link}
<p style="color:#5d6b65;font-size:13px">You can turn these emails off in Settings.</p></div>`;
    const subject = `Possible match for your ${mine.type} item: ${mine.title}`;
    const sent = await send({ to, toName: name, subject, html });
    if (!sent) console.log(`[dev] No BREVO_API_KEY set. Match email to ${to}: ${subject}`);
  }

  return { sendOtp, sendMatch };
}

module.exports = { createMailer };
