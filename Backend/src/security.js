'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
// OWASP-recommended scrypt cost: N=2^17, r=8, p=1
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const KEY_LENGTH = 64;
const SESSION_MS = 8 * 60 * 60 * 1000;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH, COST);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  const candidate = await scrypt(password, salt, KEY_LENGTH, COST);
  return crypto.timingSafeEqual(candidate, key);
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const randomToken = () => crypto.randomBytes(32).toString('base64url');

function safeEqual(a, b) {
  return crypto.timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
}

function createSessions(db, production) {
  const cookieName = production ? '__Host-session' : 'session';
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: production, path: '/' };

  function readToken(req) {
    for (const part of (req.headers.cookie || '').split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === cookieName) return rest.join('=');
    }
    return null;
  }

  async function destroy(req, res) {
    const token = readToken(req);
    if (token) await db.sessions.deleteOne({ _id: sha256(token) });
    res.clearCookie(cookieName, cookieOptions);
  }

  // A fresh token on every login prevents session fixation.
  async function create(req, res, userId) {
    await destroy(req, res);
    const token = randomToken();
    const csrfToken = randomToken();
    await db.sessions.insertOne({ _id: sha256(token), userId, csrfToken, expiresAt: new Date(Date.now() + SESSION_MS) });
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: SESSION_MS });
    return csrfToken;
  }

  // Signs a user out everywhere (optionally keeping the current session).
  const destroyAll = (userId, exceptId) => db.sessions.deleteMany(exceptId ? { userId, _id: { $ne: exceptId } } : { userId });

  async function load(req, _res, next) {
    const token = readToken(req);
    if (token) {
      const session = await db.sessions.findOne({ _id: sha256(token), expiresAt: { $gt: new Date() } });
      const user = session && await db.users.findOne({ _id: session.userId, verified: true });
      if (user) {
        req.user = { id: user._id, name: user.name, email: user.email, studentId: user.studentId, createdAt: user.createdAt, notifyMatches: user.notifyMatches !== false };
        req.csrfToken = session.csrfToken;
        req.sessionId = session._id;
      }
    }
    next();
  }

  return { create, destroy, destroyAll, load };
}

// Rejects state-changing requests that come from other websites.
function sameOriginOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const site = req.get('sec-fetch-site');
  const origin = req.get('origin');
  let foreign = Boolean(site) && !['same-origin', 'none'].includes(site);
  if (origin) {
    try { foreign = foreign || new URL(origin).host !== req.get('host'); } catch { foreign = true; }
  }
  if (foreign) return res.status(403).json({ error: 'Cross-site request blocked.' });
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Requests must be JSON.' });
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  if (!['GET', 'HEAD'].includes(req.method) && !safeEqual(req.get('x-csrf-token') || '', req.csrfToken)) {
    return res.status(403).json({ error: 'Security token missing or expired. Reload the page.' });
  }
  next();
}

module.exports = { hashPassword, verifyPassword, createSessions, sameOriginOnly, requireUser };
