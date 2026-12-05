import { api, showMessage, bindForm } from './common.js';
import { attachPasswordRules, passwordProblem } from './password.js';
import { el, button, photoElement, photoUrl, compressImage, toggleMatches } from './ui.js';

const $ = (id) => document.getElementById(id);
let csrf = '';
let page = 1;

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
bindForm(profileForm, $('profileMessage'), async ({ name, studentId }) => {
  const notifyMatches = profileForm.elements.notifyMatches.checked;
  await request('/api/account/profile', { method: 'PATCH', body: { name, studentId, notifyMatches } });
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
attachPasswordRules(passwordForm.elements.newPassword, $('rules'));
bindForm(passwordForm, $('passwordMessage'), async ({ currentPassword, newPassword, confirm }) => {
  const problem = passwordProblem(newPassword) || (newPassword !== confirm && 'New passwords do not match.');
  if (problem) {
    showMessage($('passwordMessage'), problem);
    return;
  }
  await request('/api/account/password', { method: 'POST', body: { currentPassword, newPassword } });
  passwordForm.reset();
  passwordForm.elements.newPassword.dispatchEvent(new Event('input'));
  flash('Password changed. Other devices were logged out.');
});

// ---------- Posts ----------
const editForm = $('editForm');
let editingItem = null;
const editPhoto = $('editPhoto');
const removePhoto = $('removePhoto');

function showEditPhoto(item) {
  editPhoto.hidden = !item.hasImage;
  removePhoto.hidden = !item.hasImage;
  if (item.hasImage) editPhoto.src = photoUrl(item);
}

function startEdit(item) {
  editingItem = item;
  for (const name of ['type', 'title', 'category', 'date', 'location', 'description']) editForm.elements[name].value = item[name];
  editForm.elements.photo.value = '';
  showEditPhoto(item);
  showMessage($('editMessage'), '');
  editForm.hidden = false;
  editForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

bindForm(editForm, $('editMessage'), async ({ photo, ...fields }) => {
  const file = editForm.elements.photo.files[0];
  const image = file ? await compressImage(file) : null;
  await request(`/api/items/${editingItem.id}`, { method: 'PUT', body: fields });
  if (image) await request(`/api/items/${editingItem.id}/image`, { method: 'PUT', body: { image } });
  editForm.hidden = true;
  flash('Post updated.');
  await loadPosts();
});

removePhoto.addEventListener('click', async () => {
  try {
    await request(`/api/items/${editingItem.id}/image`, { method: 'DELETE' });
    editingItem = { ...editingItem, hasImage: false };
    showEditPhoto(editingItem);
    await loadPosts();
  } catch (error) {
    showMessage($('editMessage'), error.message);
  }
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
  const matchPanel = el('div', 'matches');
  matchPanel.hidden = true;
  info.append(
    el('strong', '', item.title),
    el('span', 'muted', `${item.type === 'lost' ? 'Lost' : 'Found'} · ${item.category} · ${item.location} · ${item.date} · ${item.status === 'open' ? 'Open' : 'Resolved'}`),
  );
  const open = item.status === 'open';
  const buttons = el('div', 'buttons');
  buttons.append(
    ...(open ? [button('Possible matches', 'outline', () => toggleMatches(request, item, matchPanel))] : []),
    button('Edit', 'outline', () => startEdit(item)),
    button(open ? 'Mark resolved' : 'Reopen', 'outline', () => changePost(item.id, 'PATCH', { status: open ? 'resolved' : 'open' }, 'Post updated.')),
    button('Delete', 'danger', () => {
      if (window.confirm('Delete this post permanently?')) changePost(item.id, 'DELETE', undefined, 'Post deleted.');
    }),
  );
  if (item.hasImage) row.prepend(photoElement(item, 'thumb'));
  row.append(info, buttons, matchPanel);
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
  profileForm.elements.notifyMatches.checked = me.user.notifyMatches;
  $('currentEmail').textContent = me.user.email;
  const { categories } = await request('/api/items/stats');
  editForm.elements.category.append(...categories.map((name) => new Option(name, name)));
  const now = new Date();
  editForm.elements.date.max = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  await loadPosts();
} catch (error) {
  showMessage($('notice'), error.message);
}
