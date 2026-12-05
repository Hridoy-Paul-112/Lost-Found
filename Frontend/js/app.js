import { api, showMessage } from './common.js';
import { el, button, photoElement, compressImage, toggleMatches, mailtoFor } from './ui.js';

const $ = (id) => document.getElementById(id);
const reportForm = $('reportForm');
const searchForm = $('searchForm');
let csrf = '';
let reportType = 'lost';

async function request(url, options = {}) {
  try {
    return await api(url, { ...options, csrf });
  } catch (error) {
    if (error.status === 401) window.location.assign('/login');
    throw error;
  }
}

function itemCard(item) {
  const card = el('article', `item ${item.type}`);
  const top = el('div', 'item-top');
  top.append(el('span', 'badge', item.type === 'lost' ? 'Lost' : 'Found'), el('span', 'muted', item.category));
  if (item.status === 'resolved') top.append(el('span', 'badge done', 'Resolved'));
  const date = new Date(`${item.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  if (item.hasImage) card.append(photoElement(item));
  card.append(top, el('h3', '', item.title), el('p', 'meta', `${item.location} · ${date}`), el('p', 'description', item.description));

  const foot = el('div', 'item-foot');
  let panel = null;
  if (item.mine) {
    const open = item.status === 'open';
    panel = el('div', 'matches');
    panel.hidden = true;
    if (open) foot.append(button('Possible matches', 'outline', () => toggleMatches(request, item, panel)));
    foot.append(
      button(open ? 'Mark resolved' : 'Reopen', 'outline', () => change(item.id, 'PATCH', { status: open ? 'resolved' : 'open' })),
      button('Delete', 'danger', () => {
        if (window.confirm('Delete this post permanently?')) change(item.id, 'DELETE');
      }),
    );
  } else if (item.ownerEmail) {
    const link = el('a', 'button small outline', `Email ${item.ownerName}`);
    link.href = mailtoFor(item);
    foot.append(link, el('span', 'muted email', item.ownerEmail));
  } else {
    foot.append(el('span', 'muted', `Posted by ${item.ownerName}`));
  }
  card.append(foot);
  if (panel) card.append(panel);
  return card;
}

async function change(id, method, body) {
  try {
    await request(`/api/items/${id}`, { method, body });
    showMessage($('notice'), method === 'DELETE' ? 'Post deleted.' : 'Post updated.', 'success');
    await render();
  } catch (error) {
    showMessage($('notice'), error.message);
  }
}

async function list(params, grid, pager, emptyText, page = 1) {
  const data = await request(`/api/items?${new URLSearchParams({ ...params, page })}`);
  if (!data.items.length && page > 1) return list(params, grid, pager, emptyText, data.pages);
  grid.replaceChildren(...data.items.map(itemCard));
  if (!data.items.length) grid.append(el('p', 'empty', emptyText));
  pager.replaceChildren();
  if (data.pages > 1) {
    const previous = button('Previous', 'outline', () => list(params, grid, pager, emptyText, page - 1));
    const next = button('Next', 'outline', () => list(params, grid, pager, emptyText, page + 1));
    previous.disabled = page <= 1;
    next.disabled = page >= data.pages;
    pager.append(previous, el('span', 'muted', `Page ${page} of ${data.pages}`), next);
  }
  return data;
}

async function loadStats() {
  const { stats, categories } = await request('/api/items/stats');
  for (const key of ['Lost', 'Found', 'Resolved', 'Mine']) $(`stat${key}`).textContent = stats[key.toLowerCase()];
  for (const form of [reportForm, searchForm]) {
    const select = form.elements.category;
    if (select.options.length === 1) select.append(...categories.map((name) => new Option(name, name)));
  }
}

async function runSearch() {
  const params = Object.fromEntries([...new FormData(searchForm)].filter(([, value]) => value.trim()));
  const data = await list(params, $('results'), $('searchPager'), 'Nothing matches yet. Try fewer filters.');
  $('resultCount').textContent = `${data.total} ${data.total === 1 ? 'post' : 'posts'}`;
}

async function render() {
  const route = ['home', 'lost', 'found', 'search'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  const view = route === 'lost' || route === 'found' ? 'report' : route;
  for (const section of document.querySelectorAll('[data-view]')) section.hidden = section.dataset.view !== view;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${route}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (view === 'report') {
    reportType = route;
    $('reportTitle').textContent = `Report a ${route} item`;
    $('dateLabel').textContent = `Date ${route}`;
    $('locationLabel').textContent = `Where was it ${route}?`;
    const now = new Date();
    reportForm.elements.date.max = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    showMessage($('reportMessage'), '');
  }
  try {
    await loadStats();
    if (view === 'home') await list({ mine: '1' }, $('myItems'), $('myPager'), 'You have not posted anything yet.');
    if (view === 'search') await runSearch();
  } catch (error) {
    showMessage($('notice'), error.message);
  }
}

const photoInput = reportForm.elements.photo;
const photoPreview = $('photoPreview');
photoInput.addEventListener('change', () => {
  const file = photoInput.files[0];
  if (photoPreview.src.startsWith('blob:')) URL.revokeObjectURL(photoPreview.src);
  photoPreview.hidden = !file;
  if (file) photoPreview.src = URL.createObjectURL(file);
});

reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = reportForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const { photo, ...fields } = Object.fromEntries(new FormData(reportForm));
    const file = photoInput.files[0];
    // Shrink the photo first, so a bad file is reported before anything is posted.
    const image = file ? await compressImage(file) : null;
    const created = await request('/api/items', { method: 'POST', body: { ...fields, type: reportType } });
    let photoError = '';
    if (image) {
      try {
        await request(`/api/items/${created.id}/image`, { method: 'PUT', body: { image } });
      } catch (error) {
        photoError = error.message;
      }
    }
    reportForm.reset();
    photoPreview.hidden = true;
    window.location.hash = 'home';
    if (photoError) showMessage($('notice'), `Your post is on the board, but the photo was not added: ${photoError}`);
    else showMessage($('notice'), 'Your post is now on the board.', 'success');
  } catch (error) {
    showMessage($('reportMessage'), error.message);
  } finally {
    submit.disabled = false;
  }
});

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  runSearch().catch((error) => showMessage($('notice'), error.message));
});

$('logout').addEventListener('click', async () => {
  try {
    await request('/api/auth/logout', { method: 'POST', body: {} });
    window.location.assign('/login');
  } catch (error) {
    showMessage($('notice'), error.message);
  }
});

window.addEventListener('hashchange', () => {
  // Keep the success note that appears right after publishing.
  if (location.hash !== '#home') showMessage($('notice'), '');
  window.scrollTo(0, 0);
  render();
});

try {
  const me = await request('/api/auth/me');
  csrf = me.csrfToken;
  $('userName').textContent = me.user.name;
  $('studentId').textContent = me.user.studentId;
  await render();
} catch (error) {
  showMessage($('notice'), error.message);
}
