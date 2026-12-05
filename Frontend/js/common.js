export async function api(url, { method = 'GET', body, csrf } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-CSRF-Token'] = csrf;
  let response;
  try {
    response = await fetch(url, { method, headers, body: body && JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new Error('Cannot reach the server. Check your connection.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed.');
    error.status = response.status;
    error.data = data;
    error.retryAfter = data.retryAfter || 0;
    throw error;
  }
  return data;
}

const hideTimers = new WeakMap();

// Errors stay until the next action; success messages fade out after a few seconds.
export function showMessage(element, text, type = 'error') {
  clearTimeout(hideTimers.get(element));
  element.textContent = text;
  element.className = `${element.className.replace(/\b(error|success)\b/g, '').trim()} ${type}`;
  element.hidden = !text;
  if (text && type === 'success') {
    hideTimers.set(element, setTimeout(() => { element.hidden = true; }, 6000));
  }
}

// Disables a button and counts down; calls onTick(secondsLeft) every second and re-enables at 0.
export function countdown(button, seconds, onTick) {
  let left = seconds;
  button.disabled = true;
  onTick(left);
  const timer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(timer);
      button.disabled = false;
    }
    onTick(left);
  }, 1000);
}

// Used after "3 wrong attempts": shows a live message and keeps the button off for the pause.
export function lockout(button, message, seconds) {
  countdown(button, seconds, (left) => {
    if (left > 0) showMessage(message, `Too many wrong attempts. You can try again in ${left} ${left === 1 ? 'second' : 'seconds'}.`);
    else showMessage(message, '');
  });
}

// Resend-style button that waits before it can be used again.
export function cooldownButton(button, label, seconds = 60) {
  countdown(button, seconds, (left) => { button.textContent = left > 0 ? `${label} (${left}s)` : label; });
}

// Wires a form: blocks double submits, shows errors, and starts the 60 second pause on HTTP 429.
export function bindForm(form, message, handler) {
  const submit = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showMessage(message, '');
    submit.disabled = true;
    let paused = false;
    try {
      await handler(Object.fromEntries(new FormData(form)), form);
    } catch (error) {
      if (error.retryAfter && error.status === 429) {
        paused = true;
        lockout(submit, message, error.retryAfter);
      } else {
        showMessage(message, error.message);
      }
    } finally {
      if (!paused) submit.disabled = false;
    }
  });
}

export function bindShowPassword(checkbox, inputs) {
  checkbox.addEventListener('change', () => {
    for (const input of inputs) input.type = checkbox.checked ? 'text' : 'password';
  });
}
