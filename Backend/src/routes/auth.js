'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { hashPassword, verifyPassword, requireUser } = require('../security');
const { InputError, LockedError, MailError } = require('../errors');
const v = require('../validate');

const DAY_MS = 24 * 60 * 60 * 1000;
// Used to spend the same time on unknown emails, so timing does not reveal who has an account.
const dummyHash = hashPassword('not-a-real-password');

function authRoutes({ db, sessions, throttle, otp, limitScale = 1 }) {
  const router = express.Router();
  const limiter = (limit, options = {}) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: limit * limitScale,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a few minutes.' },
    ...options,
  });

  // Sends the sign-up code. A recent code still being valid is not an error for the caller.
  async function sendRegisterCode(user) {
    try {
      await otp.issue(`register:${user.email}`, { to: user.email, name: user.name, purpose: 'register' });
    } catch (error) {
      if (!(error instanceof LockedError)) throw error;
    }
  }

  router.post('/register', limiter(10), async (req, res) => {
    const name = v.text(req.body.name, 'Name', 2, 60);
    const email = v.email(req.body.email);
    const studentId = v.studentId(req.body.studentId);
    const password = v.password(req.body.password);
    const passwordHash = await hashPassword(password);

    // An earlier sign-up that was never verified must not block the real owner of this email.
    await db.users.deleteMany({ verified: false, $or: [{ email }, { studentId }] });
    const user = { name, email, studentId, passwordHash, verified: false, createdAt: new Date(), expireAt: new Date(Date.now() + DAY_MS) };
    try {
      await db.users.insertOne(user);
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'That email or student ID is already registered.' });
      throw error;
    }
    await sendRegisterCode(user);
    res.status(201).json({ ok: true, email });
  });

  router.post('/verify', limiter(60), async (req, res) => {
    const email = v.email(req.body.email);
    const code = v.code(req.body.code);
    await otp.check(`register:${email}`, code);
    const user = await db.users.findOne({ email, verified: false });
    if (!user) throw new InputError('This account is already verified. Please log in.');
    await db.users.updateOne({ _id: user._id }, { $set: { verified: true }, $unset: { expireAt: '' } });
    await sessions.create(req, res, user._id);
    res.json({ ok: true });
  });

  router.post('/resend', limiter(10), async (req, res) => {
    const email = v.email(req.body.email);
    const user = await db.users.findOne({ email, verified: false });
    if (user) await otp.issue(`register:${email}`, { to: email, name: user.name, purpose: 'register' });
    res.json({ ok: true });
  });

  router.post('/login', limiter(30, { skipSuccessfulRequests: true }), async (req, res) => {
    const email = v.email(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password.slice(0, 128) : '';
    const key = `login:${email}`;
    await throttle.guard(key);

    const user = await db.users.findOne({ email });
    const matches = await verifyPassword(password, user ? user.passwordHash : await dummyHash);
    if (!user || !matches) {
      const result = await throttle.fail(key);
      if (result.locked) throw new LockedError(throttle.LOCK_SECONDS);
      return res.status(401).json({ error: `Invalid email or password. ${result.left} ${result.left === 1 ? 'attempt' : 'attempts'} left.` });
    }
    await throttle.clear(key);
    if (!user.verified) {
      await sendRegisterCode(user);
      return res.status(403).json({ error: 'Please verify your email first. We sent you a new code.', needsVerification: true, email });
    }
    await sessions.create(req, res, user._id);
    res.json({ ok: true });
  });

  // Always answers the same way, so nobody can use this form to find out who has an account.
  router.post('/forgot', limiter(10), async (req, res) => {
    const email = v.email(req.body.email);
    const user = await db.users.findOne({ email, verified: true });
    if (user) {
      try {
        await otp.issue(`reset:${email}`, { to: email, name: user.name, purpose: 'reset' });
      } catch (error) {
        if (!(error instanceof LockedError)) console.error(error instanceof MailError ? error.message : error);
      }
    }
    res.json({ ok: true });
  });

  router.post('/reset', limiter(30), async (req, res) => {
    const email = v.email(req.body.email);
    const code = v.code(req.body.code);
    const password = v.password(req.body.password, 'New password');
    await otp.check(`reset:${email}`, code);
    const user = await db.users.findOne({ email, verified: true });
    if (!user) throw new InputError('Wrong or expired code.');
    await db.users.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } });
    await sessions.destroyAll(user._id);
    await throttle.clear(`login:${email}`);
    res.json({ ok: true });
  });

  router.get('/me', requireUser, (req, res) => res.json({ user: req.user, csrfToken: req.csrfToken }));

  router.post('/logout', requireUser, async (req, res) => {
    await sessions.destroy(req, res);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { authRoutes };
