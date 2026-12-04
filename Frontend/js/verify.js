import { api, showMessage, bindForm, cooldownButton } from './common.js';

const email = new URLSearchParams(location.search).get('email') || '';
const form = document.getElementById('verifyForm');
const message = document.getElementById('message');
const resend = document.getElementById('resend');

if (!email) window.location.assign('/register');
document.getElementById('sentTo').textContent = email;

// A code was just emailed, so resending is paused for the first minute.
cooldownButton(resend, 'Send a new code');

bindForm(form, message, async ({ code }) => {
  await api('/api/auth/verify', { method: 'POST', body: { email, code } });
  window.location.assign('/');
});

resend.addEventListener('click', async () => {
  resend.disabled = true;
  try {
    await api('/api/auth/resend', { method: 'POST', body: { email } });
    showMessage(message, 'A new code is on its way.', 'success');
    cooldownButton(resend, 'Send a new code');
  } catch (error) {
    showMessage(message, error.message);
    if (error.retryAfter) cooldownButton(resend, 'Send a new code', error.retryAfter);
    else resend.disabled = false;
  }
});
