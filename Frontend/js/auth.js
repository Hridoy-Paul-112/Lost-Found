import { api, showMessage, bindForm, bindShowPassword } from './common.js';
import { attachPasswordRules, passwordProblem } from './password.js';

const form = document.getElementById('authForm');
const message = document.getElementById('message');
const kind = form.dataset.kind;

bindShowPassword(document.getElementById('showPassword'), ['password', 'confirm'].map((name) => form.elements[name]).filter(Boolean));

const rules = document.getElementById('rules');
if (rules) attachPasswordRules(form.elements.password, rules);

const toVerify = (email) => window.location.assign(`/verify?email=${encodeURIComponent(email)}`);

bindForm(form, message, async ({ confirm, ...body }) => {
  if (kind === 'register') {
    const problem = passwordProblem(body.password) || (body.password !== confirm && 'Passwords do not match.');
    if (problem) {
      showMessage(message, problem);
      return;
    }
  }
  try {
    const data = await api(`/api/auth/${kind}`, { method: 'POST', body });
    if (kind === 'register') toVerify(data.email);
    else window.location.assign('/');
  } catch (error) {
    // Correct password but email not verified yet: the server already sent a new code.
    if (error.data?.needsVerification) toVerify(error.data.email);
    else throw error;
  }
});
