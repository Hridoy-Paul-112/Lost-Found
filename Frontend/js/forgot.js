import { api, showMessage, bindForm, bindShowPassword, cooldownButton } from './common.js';

const $ = (id) => document.getElementById(id);
const emailForm = $('emailForm');
const resetForm = $('resetForm');
const message = $('message');
const resend = $('resend');
let email = '';

bindShowPassword($('showPassword'), [resetForm.elements.password, resetForm.elements.confirm]);

bindForm(emailForm, message, async (body) => {
  await api('/api/auth/forgot', { method: 'POST', body });
  email = body.email.trim().toLowerCase();
  emailForm.hidden = true;
  resetForm.hidden = false;
  $('sentTo').textContent = email;
  showMessage(message, 'If that email has an account, a code has been sent.', 'success');
  cooldownButton(resend, 'Send a new code');
});

bindForm(resetForm, message, async ({ code, password, confirm }) => {
  if (password !== confirm) {
    showMessage(message, 'Passwords do not match.');
    return;
  }
  await api('/api/auth/reset', { method: 'POST', body: { email, code, password } });
  showMessage(message, 'Password changed. Taking you to the login page…', 'success');
  setTimeout(() => window.location.assign('/login'), 1500);
});

resend.addEventListener('click', async () => {
  resend.disabled = true;
  try {
    await api('/api/auth/forgot', { method: 'POST', body: { email } });
    showMessage(message, 'If that email has an account, a new code has been sent.', 'success');
    cooldownButton(resend, 'Send a new code');
  } catch (error) {
    showMessage(message, error.message);
    resend.disabled = false;
  }
});
