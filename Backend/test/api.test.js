'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createFakeDb } = require('./fakeMongo');
const { ensureIndexes } = require('../src/db');

const db = createFakeDb();
const outbox = [];
const matchMail = [];
const mailer = {
  sendOtp: async (mail) => { outbox.push(mail); },
  sendMatch: async (mail) => { matchMail.push(mail); },
};
let server;
let base;

before(async () => {
  await ensureIndexes(db);
  await new Promise((resolve) => {
  server = createApp({ db, mailer, secret: 'test-secret-test-secret', limitScale: 1000 }).listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
  });
});
after(() => server.close());

function client() {
  let cookie = '';
  let csrf = '';
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf, ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie().at(-1);
    if (set) cookie = set.split(';')[0];
    const raw = await res.text();
    let data = raw;
    try { data = JSON.parse(raw); } catch { /* not JSON */ }
    return { status: res.status, data, headers: res.headers, set };
  };
  call.loadToken = async () => { csrf = (await call('GET', '/api/auth/me')).data.csrfToken; };
  return call;
}

const person = (n, extra = {}) => ({ name: `User ${n}`, email: `${n}@campus.edu`, studentId: `id-${n}`, password: 'secret1!', ...extra });
const lastCode = (to) => outbox.filter((mail) => mail.to === to).at(-1)?.code;
const item = { type: 'lost', title: 'Black wallet', category: 'Accessories', location: 'Library', date: '2026-01-15', description: 'Leather wallet with a student card.' };

// Skips the real-time pause by moving a lock into the past.
const unlock = (key) => db.throttles.updateOne({ _id: key }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
const expireCooldown = (key) => db.otps.updateOne({ _id: key }, { $set: { createdAt: new Date(Date.now() - 61000) } });

async function signUp(n) {
  const api = client();
  assert.equal((await api('POST', '/api/auth/register', person(n))).status, 201);
  const res = await api('POST', '/api/auth/verify', { email: person(n).email, code: lastCode(person(n).email) });
  assert.equal(res.status, 200);
  await api.loadToken();
  return api;
}

test('pages and API require login', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/')).status, 302);
  assert.equal((await anon('GET', '/settings')).status, 302);
  assert.equal((await anon('GET', '/api/items')).status, 401);
  assert.equal((await anon('GET', '/verify')).status, 200);
  assert.equal((await anon('GET', '/forgot')).status, 200);
});

test('password needs 6+ characters with a letter, a number and a special character', async () => {
  const api = client();
  const tryPassword = (name, password) => api('POST', '/api/auth/register', person(name, { password }));
  assert.equal((await tryPassword('p1', 'a1!')).status, 400, 'too short');
  assert.equal((await tryPassword('p2', 'abcdef!')).status, 400, 'no number');
  assert.equal((await tryPassword('p3', '123456!')).status, 400, 'no letter');
  assert.equal((await tryPassword('p4', 'abc1234')).status, 400, 'no special character');
  assert.equal((await tryPassword('p5', 'abc 123')).status, 400, 'a space is not a special character');
  assert.match((await tryPassword('p6', 'abcdef')).data.error, /letter, a number and a special character/);
  assert.equal((await tryPassword('p7', 'ab12#$')).status, 201, 'exactly 6 characters is fine');
});

test('registering emails a 6-digit code, stores only a hash, and does not log in yet', async () => {
  const api = client();
  const res = await api('POST', '/api/auth/register', person('alice'));
  assert.equal(res.status, 201);
  assert.equal(res.set, undefined);
  const code = lastCode('alice@campus.edu');
  assert.match(code, /^\d{6}$/);
  const stored = await db.otps.findOne({ _id: 'register:alice@campus.edu' });
  assert.notEqual(stored.hash, code);
  assert.ok(!JSON.stringify(stored).includes(code));
  const user = await db.users.findOne({ email: 'alice@campus.edu' });
  assert.equal(user.verified, false);
  assert.ok(user.expireAt);
  assert.match(user.passwordHash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal((await api('GET', '/api/items')).status, 401);
});

test('a verified email or student ID cannot be registered twice', async () => {
  await signUp('twin');
  const api = client();
  assert.equal((await api('POST', '/api/auth/register', person('twin', { studentId: 'other-1' }))).status, 409);
  assert.equal((await api('POST', '/api/auth/register', person('twin2', { studentId: 'ID-TWIN' }))).status, 409);
});

test('accounts made under the old rules can still log in', async () => {
  const { hashPassword } = require('../src/security');
  await db.users.insertOne({ name: 'Old', email: 'old@campus.edu', studentId: 'OLD-1', passwordHash: await hashPassword('oldpass1'), verified: true, createdAt: new Date() });
  assert.equal((await client()('POST', '/api/auth/login', { email: 'old@campus.edu', password: 'oldpass1' })).status, 200);
});

test('unverified accounts cannot log in and get a fresh code', async () => {
  const api = client();
  await db.otps.deleteOne({ _id: 'register:alice@campus.edu' });
  const res = await api('POST', '/api/auth/login', { email: 'alice@campus.edu', password: 'secret1!' });
  assert.equal(res.status, 403);
  assert.equal(res.data.needsVerification, true);
  assert.match(lastCode('alice@campus.edu'), /^\d{6}$/);
});

test('3 wrong codes lock verification for 60 seconds, even for the right code', async () => {
  const api = client();
  const email = 'alice@campus.edu';
  const right = lastCode(email);
  const wrong = right === '000000' ? '111111' : '000000';
  const first = await api('POST', '/api/auth/verify', { email, code: wrong });
  assert.equal(first.status, 400);
  assert.match(first.data.error, /2 of 3 attempts left/);
  assert.equal((await api('POST', '/api/auth/verify', { email, code: wrong })).status, 400);
  const third = await api('POST', '/api/auth/verify', { email, code: wrong });
  assert.equal(third.status, 429);
  assert.equal(third.data.retryAfter, 60);
  assert.equal(third.headers.get('retry-after'), '60');
  const locked = await api('POST', '/api/auth/verify', { email, code: right });
  assert.equal(locked.status, 429);
  assert.ok(locked.data.retryAfter > 0 && locked.data.retryAfter <= 60);
  await unlock('otp:register:alice@campus.edu');
  const ok = await api('POST', '/api/auth/verify', { email, code: right });
  assert.equal(ok.status, 200);
  assert.match(ok.set, /HttpOnly/);
  assert.match(ok.set, /SameSite=Strict/);
  assert.equal((await db.users.findOne({ email })).verified, true);
  assert.equal((await db.users.findOne({ email })).expireAt, undefined);
});

test('a code works only once', async () => {
  const api = client();
  const res = await api('POST', '/api/auth/verify', { email: 'alice@campus.edu', code: '123456' });
  assert.equal(res.status, 400);
});

test('resend is paused for 60 seconds', async () => {
  const api = client();
  await api('POST', '/api/auth/register', person('resend'));
  const early = await api('POST', '/api/auth/resend', { email: 'resend@campus.edu' });
  assert.equal(early.status, 429);
  await expireCooldown('register:resend@campus.edu');
  assert.equal((await api('POST', '/api/auth/resend', { email: 'resend@campus.edu' })).status, 200);
});

test('3 wrong passwords lock login for 60 seconds', async () => {
  const api = client();
  const login = (password) => api('POST', '/api/auth/login', { email: 'alice@campus.edu', password });
  const one = await login('nope-1');
  assert.equal(one.status, 401);
  assert.match(one.data.error, /2 attempts left/);
  assert.equal((await login('nope-2')).status, 401);
  const three = await login('nope-3');
  assert.equal(three.status, 429);
  assert.equal(three.data.retryAfter, 60);
  assert.equal((await login('secret1!')).status, 429, 'right password is refused during the pause');
  await unlock('login:alice@campus.edu');
  assert.equal((await login('secret1!')).status, 200);
});

test('unknown emails are throttled the same way and look the same', async () => {
  const api = client();
  const login = () => api('POST', '/api/auth/login', { email: 'ghost@campus.edu', password: 'whatever1' });
  assert.equal((await login()).status, 401);
  assert.equal((await login()).status, 401);
  assert.equal((await login()).status, 429);
});

test('forgot password: same answer for unknown emails, then reset with a code', async () => {
  const api = client();
  const before = outbox.length;
  assert.equal((await api('POST', '/api/auth/forgot', { email: 'nobody@campus.edu' })).status, 200);
  assert.equal(outbox.length, before, 'no email is sent to unknown addresses');

  const logged = await signUp('carol');
  assert.equal((await api('POST', '/api/auth/forgot', { email: 'carol@campus.edu' })).status, 200);
  const code = lastCode('carol@campus.edu');
  assert.equal(outbox.at(-1).purpose, 'reset');

  assert.equal((await api('POST', '/api/auth/reset', { email: 'carol@campus.edu', code, password: '12345' })).status, 400, 'new password too short');
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await api('POST', '/api/auth/reset', { email: 'carol@campus.edu', code: wrong, password: 'newpass1!' })).status, 400);
  assert.equal((await api('POST', '/api/auth/reset', { email: 'carol@campus.edu', code, password: 'newpass1!' })).status, 200);

  assert.equal((await logged('GET', '/api/items')).status, 401, 'old sessions are signed out');
  assert.equal((await api('POST', '/api/auth/login', { email: 'carol@campus.edu', password: 'secret1!' })).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { email: 'carol@campus.edu', password: 'newpass1!' })).status, 200);
});

test('reset code is locked after 3 wrong tries', async () => {
  const api = client();
  await api('POST', '/api/auth/forgot', { email: 'carol@campus.edu' });
  const attempt = () => api('POST', '/api/auth/reset', { email: 'carol@campus.edu', code: '000000', password: 'another1!' });
  const results = [];
  for (let i = 0; i < 4; i += 1) results.push((await attempt()).status);
  assert.deepEqual(results, [400, 400, 429, 429]);
});

test('posts: create, search, edit, resolve, delete, ownership', async () => {
  const bob = await signUp('bob');
  const dave = await signUp('dave');
  const created = await bob('POST', '/api/items', item);
  assert.equal(created.status, 201);
  const id = created.data.id;

  const list = await dave('GET', '/api/items?q=WALLET&type=lost');
  assert.equal(list.data.total, 1);
  assert.equal(list.data.items[0].ownerEmail, 'bob@campus.edu');
  assert.equal(list.data.items[0].mine, false);
  assert.equal((await dave('GET', '/api/items?q=.*')).data.total, 0, 'search text is not a regex');

  assert.equal((await dave('PUT', `/api/items/${id}`, { ...item, title: 'Hacked' })).status, 404);
  assert.equal((await dave('DELETE', `/api/items/${id}`)).status, 404);
  assert.equal((await dave('PATCH', `/api/items/${id}`, { status: 'resolved' })).status, 404);

  assert.equal((await bob('PUT', `/api/items/${id}`, { ...item, title: 'Brown wallet', type: 'found' })).status, 200);
  const mine = (await bob('GET', '/api/items?mine=1')).data.items[0];
  assert.equal(mine.title, 'Brown wallet');
  assert.equal(mine.type, 'found');
  assert.equal((await bob('PUT', `/api/items/${id}`, { ...item, date: '2999-01-01' })).status, 400);

  await bob('PATCH', `/api/items/${id}`, { status: 'resolved' });
  assert.equal((await dave('GET', '/api/items?status=resolved')).data.items[0].ownerEmail, null);
  assert.equal((await bob('GET', '/api/items/stats')).data.stats.resolved, 1);
  assert.equal((await dave('GET', '/api/items/not-an-id')).status, 404);
  assert.equal((await bob('DELETE', `/api/items/${id}`)).status, 200);
});

test('settings: profile update and duplicate student ID', async () => {
  const eve = await signUp('eve');
  await signUp('frank');
  assert.equal((await eve('PATCH', '/api/account/profile', { name: 'Eve New', studentId: 'new-id-9' })).status, 200);
  const me = (await eve('GET', '/api/auth/me')).data.user;
  assert.equal(me.name, 'Eve New');
  assert.equal(me.studentId, 'NEW-ID-9');
  assert.equal((await eve('PATCH', '/api/account/profile', { name: 'Eve', studentId: 'id-frank' })).status, 409);
});

test('settings: change password needs the current one and locks after 3 wrong', async () => {
  const gina = await signUp('gina');
  const other = client();
  await other('POST', '/api/auth/login', { email: 'gina@campus.edu', password: 'secret1!' });
  await other.loadToken();

  assert.equal((await gina('POST', '/api/account/password', { currentPassword: 'secret1!', newPassword: '12345' })).status, 400);
  assert.equal((await gina('POST', '/api/account/password', { currentPassword: 'bad-1', newPassword: 'newsecret1!' })).status, 400);
  assert.equal((await gina('POST', '/api/account/password', { currentPassword: 'bad-2', newPassword: 'newsecret1!' })).status, 400);
  assert.equal((await gina('POST', '/api/account/password', { currentPassword: 'bad-3', newPassword: 'newsecret1!' })).status, 429);
  assert.equal((await gina('POST', '/api/account/password', { currentPassword: 'secret1!', newPassword: 'newsecret1!' })).status, 429);

  const gid = (await gina('GET', '/api/auth/me')).data.user.id;
  await unlock(`pw:${gid}`);
  assert.equal((await gina('POST', '/api/account/password', { currentPassword: 'secret1!', newPassword: 'newsecret1!' })).status, 200);
  assert.equal((await gina('GET', '/api/items')).status, 200, 'this device stays logged in');
  assert.equal((await other('GET', '/api/items')).status, 401, 'other devices are logged out');
  assert.equal((await client()('POST', '/api/auth/login', { email: 'gina@campus.edu', password: 'newsecret1!' })).status, 200);
});

test('settings: change email through a code sent to the new address', async () => {
  const hank = await signUp('hank');
  await signUp('ivy');
  assert.equal((await hank('POST', '/api/account/email/request', { newEmail: 'ivy@campus.edu', password: 'secret1!' })).status, 409);
  assert.equal((await hank('POST', '/api/account/email/request', { newEmail: 'hank2@campus.edu', password: 'wrong-pw' })).status, 400);
  assert.equal((await hank('POST', '/api/account/email/request', { newEmail: 'hank2@campus.edu', password: 'secret1!' })).status, 200);
  assert.equal(outbox.at(-1).to, 'hank2@campus.edu');
  assert.equal(outbox.at(-1).purpose, 'email');
  assert.equal((await hank('POST', '/api/account/email/confirm', { code: '000000' })).status, 400);
  assert.equal((await hank('POST', '/api/account/email/confirm', { code: lastCode('hank2@campus.edu') })).status, 200);
  assert.equal((await hank('GET', '/api/auth/me')).data.user.email, 'hank2@campus.edu');
  assert.equal((await client()('POST', '/api/auth/login', { email: 'hank2@campus.edu', password: 'secret1!' })).status, 200);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'hank@campus.edu', password: 'secret1!' })).status, 401);
});

test('settings: delete all posts, then delete the account', async () => {
  const jo = await signUp('jo');
  await jo('POST', '/api/items', item);
  await jo('POST', '/api/items', { ...item, title: 'Blue umbrella' });
  assert.equal((await jo('DELETE', '/api/account/posts')).data.deleted, 2);
  assert.equal((await jo('GET', '/api/items?mine=1')).data.total, 0);

  await jo('POST', '/api/items', item);
  assert.equal((await jo('DELETE', '/api/account', { password: 'wrong-pw' })).status, 400);
  const gone = await jo('DELETE', '/api/account', { password: 'secret1!' });
  assert.equal(gone.status, 200);
  assert.equal(await db.users.findOne({ email: 'jo@campus.edu' }), null);
  assert.equal(await db.items.countDocuments({ title: 'Black wallet', userId: { $exists: true }, description: 'x' }), 0);
  assert.equal((await jo('GET', '/api/items')).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'jo@campus.edu', password: 'secret1!' })).status, 401);
});

test('state-changing requests need a CSRF token and a same-origin request', async () => {
  const kim = await signUp('kim');
  assert.equal((await kim('POST', '/api/items', item, { 'x-csrf-token': 'wrong' })).status, 403);
  assert.equal((await kim('POST', '/api/items', item, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await kim('POST', '/api/items', item, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await kim('DELETE', '/api/account/posts', undefined, { origin: 'https://evil.example' })).status, 403);
});

test('logout ends the session', async () => {
  const lee = await signUp('lee');
  assert.equal((await lee('POST', '/api/auth/logout', {})).status, 200);
  assert.equal((await lee('GET', '/api/items')).status, 401);
});

// ---------- photos, matches, notifications ----------
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const jpegBytes = (size = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 7), Buffer.from([0xff, 0xd9])]);
const dataUrl = (bytes, type = 'jpeg') => `data:image/${type};base64,${bytes.toString('base64')}`;
const wallet = { type: 'lost', title: 'Black leather wallet', category: 'Accessories', location: 'Library second floor', date: '2026-11-10', description: 'Black leather wallet with a student card inside.' };

test('health check works without logging in', async () => {
  const res = await client()('GET', '/healthz');
  assert.equal(res.status, 200);
  assert.equal(res.data, 'ok');
});

test('photos: upload, view, replace, remove, and delete with the post', async () => {
  const owner = await signUp('photoowner');
  const other = await signUp('photoviewer');
  const { data: { id } } = await owner('POST', '/api/items', item);
  const bytes = jpegBytes();

  assert.equal((await other('PUT', `/api/items/${id}/image`, { image: dataUrl(bytes) })).status, 404, 'only the owner can add a photo');
  assert.equal((await owner('PUT', `/api/items/${id}/image`, { image: dataUrl(bytes, 'png') })).status, 400, 'JPEG only');
  assert.equal((await owner('PUT', `/api/items/${id}/image`, { image: dataUrl(Buffer.alloc(500, 1)) })).status, 400, 'bytes must look like a JPEG');
  assert.equal((await owner('PUT', `/api/items/${id}/image`, { image: dataUrl(jpegBytes(310 * 1024)) })).status, 400, 'over 300 KB');
  assert.equal((await owner('PUT', `/api/items/${id}/image`, { image: dataUrl(jpegBytes(400 * 1024)) })).status, 413, 'request body limit');
  assert.equal((await owner('GET', `/api/items/${id}/image`)).status, 404, 'nothing stored yet');

  const put = await owner('PUT', `/api/items/${id}/image`, { image: dataUrl(bytes) });
  assert.equal(put.status, 200);
  const card = (await other('GET', '/api/items?q=wallet')).data.items.find((entry) => entry.id === id);
  assert.equal(card.hasImage, true);
  assert.equal(card.imageVersion, put.data.imageVersion);

  const anonymous = await fetch(`${base}/api/items/${id}/image`);
  assert.equal(anonymous.status, 401, 'photos need a login too');
  const seen = await other('GET', `/api/items/${id}/image`);
  assert.equal(seen.status, 200);
  assert.equal(seen.headers.get('content-type'), 'image/jpeg');
  assert.match(seen.headers.get('cache-control'), /max-age=604800/);

  assert.equal((await other('DELETE', `/api/items/${id}/image`)).status, 404);
  assert.equal((await owner('DELETE', `/api/items/${id}/image`)).status, 200);
  assert.equal((await owner('GET', `/api/items/${id}/image`)).status, 404);
  assert.equal((await owner('GET', '/api/items?mine=1')).data.items[0].hasImage, false);

  await owner('PUT', `/api/items/${id}/image`, { image: dataUrl(bytes) });
  assert.equal(await db.images.countDocuments({}), 1);
  await owner('DELETE', `/api/items/${id}`);
  assert.equal(await db.images.countDocuments({}), 0, 'photo is removed with its post');
});

test('deleting all posts or the account also removes photos', async () => {
  const user = await signUp('photoclean');
  const first = (await user('POST', '/api/items', item)).data.id;
  const second = (await user('POST', '/api/items', { ...item, title: 'Blue umbrella' })).data.id;
  await user('PUT', `/api/items/${first}/image`, { image: dataUrl(jpegBytes()) });
  await user('PUT', `/api/items/${second}/image`, { image: dataUrl(jpegBytes()) });
  assert.equal(await db.images.countDocuments({}), 2);
  await user('DELETE', '/api/account/posts');
  assert.equal(await db.images.countDocuments({}), 0);
  const third = (await user('POST', '/api/items', item)).data.id;
  await user('PUT', `/api/items/${third}/image`, { image: dataUrl(jpegBytes()) });
  await user('DELETE', '/api/account', { password: 'secret1!' });
  assert.equal(await db.images.countDocuments({}), 0);
});

test('matches: same category plus a shared detail, opposite type, other people, open only', async () => {
  const owner = await signUp('matchowner');
  const finder = await signUp('matchfinder');
  const id = (await owner('POST', '/api/items', wallet)).data.id;

  await finder('POST', '/api/items', { ...wallet, type: 'found', title: 'Wallet, black', location: 'Library', date: '2026-11-11', description: 'Found on a table.' });
  await finder('POST', '/api/items', { ...wallet, type: 'found', category: 'Keys', title: 'Black wallet keys', description: 'Different category so no match.' });
  await finder('POST', '/api/items', { ...wallet, type: 'found', title: 'Green umbrella', location: 'Cafeteria', date: '2026-02-01', description: 'Nothing alike at all here.' });
  await owner('POST', '/api/items', { ...wallet, type: 'found', title: 'My own found wallet' });
  const resolved = (await finder('POST', '/api/items', { ...wallet, type: 'found', title: 'Black wallet resolved' })).data.id;
  await finder('PATCH', `/api/items/${resolved}`, { status: 'resolved' });

  const { status, data } = await owner('GET', `/api/items/${id}/matches`);
  assert.equal(status, 200);
  assert.deepEqual(data.matches.map((entry) => entry.title), ['Wallet, black']);
  assert.equal(data.matches[0].ownerEmail, 'matchfinder@campus.edu');
  assert.equal((await finder('GET', `/api/items/${id}/matches`)).status, 404, 'only the owner sees matches');
  assert.equal((await owner('GET', '/api/items/not-an-id/matches')).status, 404);
});

test('a new matching post emails the other owner, unless they opted out', async () => {
  const lostOwner = await signUp('notifylost');
  const finderOne = await signUp('notifyfinder1');
  const finderTwo = await signUp('notifyfinder2');
  await lostOwner('POST', '/api/items', { ...wallet, title: 'Silver ring', category: 'Accessories', description: 'Thin silver ring with initials.' });

  matchMail.length = 0;
  await finderOne('POST', '/api/items', { ...wallet, type: 'found', title: 'Silver ring', description: 'Ring found near the stairs.' });
  await settle();
  assert.equal(matchMail.length, 1);
  assert.equal(matchMail[0].to, 'notifylost@campus.edu');
  assert.equal(matchMail[0].mine.title, 'Silver ring');
  assert.equal(matchMail[0].other.title, 'Silver ring');

  assert.equal((await lostOwner('PATCH', '/api/account/profile', { name: 'User notifylost', studentId: 'id-notifylost', notifyMatches: 'yes' })).status, 400);
  const off = await lostOwner('PATCH', '/api/account/profile', { name: 'User notifylost', studentId: 'id-notifylost', notifyMatches: false });
  assert.equal(off.data.user.notifyMatches, false);
  assert.equal((await lostOwner('GET', '/api/auth/me')).data.user.notifyMatches, false);

  matchMail.length = 0;
  await finderTwo('POST', '/api/items', { ...wallet, type: 'found', title: 'Silver ring', description: 'Another ring on the bench.' });
  await settle();
  assert.equal(matchMail.length, 0, 'no email after opting out');
});

test('at most 3 match emails per new post, one per person', async () => {
  const owners = [];
  for (const n of ['cap1', 'cap2', 'cap3', 'cap4']) {
    const user = await signUp(n);
    await user('POST', '/api/items', { ...wallet, title: 'Gold watch', category: 'Electronics', description: 'Gold watch with a leather strap.' });
    await user('POST', '/api/items', { ...wallet, title: 'Gold watch spare', category: 'Electronics', description: 'Second gold watch post by the same person.' });
    owners.push(user);
  }
  const finder = await signUp('capfinder');
  matchMail.length = 0;
  await finder('POST', '/api/items', { ...wallet, type: 'found', title: 'Gold watch', category: 'Electronics', description: 'A gold watch on the library desk.' });
  await settle();
  assert.equal(matchMail.length, 3);
  assert.equal(new Set(matchMail.map((mail) => mail.to)).size, 3);
});
