import { api, showMessage, bindForm } from './common.js';

const $ = (id) => document.getElementById(id);
let csrf = '';
let page = 1;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, className, onClick) {
  const node = el('button', `button small ${className}`, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

async function request(url, options = {}) {
  try {
    return await api(url, { ...options, csrf });
  } catch (error) {
    if (error.status === 401) window.location.assign('/login');
    throw error;
  }
}

function flash(text) {
  showMessage($('notice'), text, 'success');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Profile ----------
const profileForm = $('profileForm');
bindForm(profileForm, $('profileMessage'), async (body) => {
  await request('/api/account/profile', { method: 'PATCH', body });
  flash('Profile saved.');
});

// ---------- Email (needs a code sent to the new address) ----------
const emailRequestForm = $('emailRequestForm');
const emailConfirmForm = $('emailConfirmForm');
bindForm(emailRequestForm, $('emailRequestMessage'), async (body) => {
  const data = await request('/api/account/email/request', { method: 'POST', body });
  $('pendingEmail').textContent = data.email;
  emailConfirmForm.hidden = false;
  emailConfirmForm.elements.code.focus();
  showMessage($('emailRequestMessage'), 'Code sent. Check the new inbox (and spam).', 'success');
});
bindForm(emailConfirmForm, $('emailConfirmMessage'), async (body) => {
  const data = await request('/api/account/email/confirm', { method: 'POST', body });
  $('currentEmail').textContent = data.email;
  emailConfirmForm.reset();
  emailRequestForm.reset();
  emailConfirmForm.hidden = true;
  showMessage($('emailRequestMessage'), '');
  flash('Email address updated.');
});

// ---------- Password ----------
const passwordForm = $('passwordForm');
bindForm(passwordForm, $('passwordMessage'), async ({ currentPassword, newPassword, confirm }) => {
  if (newPassword !== confirm) {
    showMessage($('passwordMessage'), 'New passwords do not match.');
    return;
  }
  await request('/api/account/password', { method: 'POST', body: { currentPassword, newPassword } });
  passwordForm.reset();
  flash('Password changed. Other devices were logged out.');
});

// ---------- Posts ----------
const editForm = $('editForm');
let editingId = null;

function startEdit(item) {
  editingId = item.id;
  for (const name of ['type', 'title', 'category', 'date', 'location', 'description']) editForm.elements[name].value = item[name];
  showMessage($('editMessage'), '');
  editForm.hidden = false;
  editForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

bindForm(editForm, $('editMessage'), async (body) => {
  await request(`/api/items/${editingId}`, { method: 'PUT', body });
  editForm.hidden = true;
  flash('Post updated.');
  await loadPosts();
});
$('cancelEdit').addEventListener('click', () => { editForm.hidden = true; });

async function changePost(id, method, body, done) {
  try {
    await request(`/api/items/${id}`, { method, body });
    flash(done);
    await loadPosts();
  } catch (error) {
    showMessage($('notice'), error.message);
  }
}

function postRow(item) {
  const row = el('div', 'row');
  const info = el('div', 'info');
  info.append(
    el('strong', '', item.title),
    el('span', 'muted', `${item.type === 'lost' ? 'Lost' : 'Found'} · ${item.category} · ${item.location} · ${item.date} · ${item.status === 'open' ? 'Open' : 'Resolved'}`),
  );
  const open = item.status === 'open';
  const buttons = el('div', 'buttons');
  buttons.append(
    button('Edit', 'outline', () => startEdit(item)),
    button(open ? 'Mark resolved' : 'Reopen', 'outline', () => changePost(item.id, 'PATCH', { status: open ? 'resolved' : 'open' }, 'Post updated.')),
    button('Delete', 'danger', () => {
      if (window.confirm('Delete this post permanently?')) changePost(item.id, 'DELETE', undefined, 'Post deleted.');
    }),
  );
  row.append(info, buttons);
  return row;
}

async function loadPosts() {
  const data = await request(`/api/items?${new URLSearchParams({ mine: '1', page })}`);
  if (!data.items.length && page > 1) {
    page = data.pages;
    return loadPosts();
  }
  $('postList').replaceChildren(...data.items.map(postRow));
  if (!data.items.length) $('postList').append(el('p', 'muted', 'You have not posted anything yet.'));
  $('deletePosts').hidden = !data.total;
  const pager = $('postPager');
  pager.replaceChildren();
  if (data.pages > 1) {
    const previous = button('Previous', 'outline', () => { page -= 1; loadPosts(); });
    const next = button('Next', 'outline', () => { page += 1; loadPosts(); });
    previous.disabled = page <= 1;
    next.disabled = page >= data.pages;
    pager.append(previous, el('span', 'muted', `Page ${page} of ${data.pages}`), next);
  }
}

$('deletePosts').addEventListener('click', async () => {
  if (!window.confirm('Delete ALL of your posts permanently?')) return;
  try {
    const data = await request('/api/account/posts', { method: 'DELETE' });
    flash(`${data.deleted} ${data.deleted === 1 ? 'post' : 'posts'} deleted.`);
    page = 1;
    await loadPosts();
  } catch (error) {
    showMessage($('notice'), error.message);
  }
});

// ---------- Delete account ----------
bindForm($('deleteForm'), $('deleteMessage'), async ({ password }) => {
  if (!window.confirm('Delete your account and all your posts forever?')) return;
  await request('/api/account', { method: 'DELETE', body: { password } });
  window.location.assign('/login');
});

$('logout').addEventListener('click', async () => {
  try {
    await request('/api/auth/logout', { method: 'POST', body: {} });
    window.location.assign('/login');
  } catch (error) {
    showMessage($('notice'), error.message);
  }
});

// ---------- Start ----------
try {
  const me = await request('/api/auth/me');
  csrf = me.csrfToken;
  profileForm.elements.name.value = me.user.name;
  profileForm.elements.studentId.value = me.user.studentId;
  $('currentEmail').textContent = me.user.email;
  const { categories } = await request('/api/items/stats');
  editForm.elements.category.append(...categories.map((name) => new Option(name, name)));
  const now = new Date();
  editForm.elements.date.max = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  await loadPosts();
} catch (error) {
  showMessage($('notice'), error.message);
}
