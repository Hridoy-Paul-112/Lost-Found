import { api, showMessage } from './common.js';

const $ = (id) => document.getElementById(id);
const reportForm = $('reportForm');
const searchForm = $('searchForm');
let csrf = '';
let reportType = 'lost';

// All user content goes in through textContent, so it is never parsed as HTML.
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

function itemCard(item) {
  const card = el('article', `item ${item.type}`);
  const top = el('div', 'item-top');
  top.append(el('span', 'badge', item.type === 'lost' ? 'Lost' : 'Found'), el('span', 'muted', item.category));
  if (item.status === 'resolved') top.append(el('span', 'badge done', 'Resolved'));
  const date = new Date(`${item.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  card.append(top, el('h3', '', item.title), el('p', 'meta', `${item.location} · ${date}`), el('p', 'description', item.description));

  const foot = el('div', 'item-foot');
  if (item.mine) {
    const open = item.status === 'open';
    foot.append(
      button(open ? 'Mark resolved' : 'Reopen', 'outline', () => change(item.id, 'PATCH', { status: open ? 'resolved' : 'open' })),
      button('Delete', 'danger', () => {
        if (window.confirm('Delete this post permanently?')) change(item.id, 'DELETE');
      }),
    );
  } else if (item.ownerEmail) {
    const link = el('a', 'button small outline', `Email ${item.ownerName}`);
    link.href = `mailto:${encodeURIComponent(item.ownerEmail).replace('%40', '@')}?subject=${encodeURIComponent(`Lost & Found: ${item.title}`)}`;
    foot.append(link, el('span', 'muted email', item.ownerEmail));
  } else {
    foot.append(el('span', 'muted', `Posted by ${item.ownerName}`));
  }
  card.append(foot);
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

reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = reportForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    await request('/api/items', { method: 'POST', body: { ...Object.fromEntries(new FormData(reportForm)), type: reportType } });
    reportForm.reset();
    window.location.hash = 'home';
    showMessage($('notice'), 'Your post is now on the board.', 'success');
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
