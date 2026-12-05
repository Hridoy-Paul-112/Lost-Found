'use strict';
const express = require('express');
const { hashPassword, verifyPassword, requireUser } = require('../security');
const { InputError, LockedError } = require('../errors');
const v = require('../validate');
const { deleteItemsOf } = require('../cleanup');

function accountRoutes({ db, sessions, throttle, otp }) {
  const router = express.Router();
  router.use(requireUser);

  // Sensitive actions need the current password. 3 wrong tries lock them for 60 seconds.
  async function confirmPassword(req, password) {
    const key = `pw:${req.user.id}`;
    await throttle.guard(key);
    const user = await db.users.findOne({ _id: req.user.id });
    const ok = typeof password === 'string' && password.length <= 128 && await verifyPassword(password, user.passwordHash);
    if (!ok) {
      const result = await throttle.fail(key);
      if (result.locked) throw new LockedError(throttle.LOCK_SECONDS);
      throw new InputError(`Wrong password. ${result.left} ${result.left === 1 ? 'attempt' : 'attempts'} left.`);
    }
    await throttle.clear(key);
    return user;
  }

  const duplicate = (res) => res.status(409).json({ error: 'That value is already used by another account.' });

  router.get('/', (req, res) => res.json({ user: req.user }));

  router.patch('/profile', async (req, res) => {
    const name = v.text(req.body.name, 'Name', 2, 60);
    const studentId = v.studentId(req.body.studentId);
    const changes = { name, studentId };
    if (req.body.notifyMatches !== undefined) {
      if (typeof req.body.notifyMatches !== 'boolean') throw new InputError('Choose a valid email setting.');
      changes.notifyMatches = req.body.notifyMatches;
    }
    try {
      await db.users.updateOne({ _id: req.user.id }, { $set: changes });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'That student ID is already registered.' });
      throw error;
    }
    res.json({ user: { ...req.user, ...changes } });
  });

  router.post('/email/request', async (req, res) => {
    const newEmail = v.email(req.body.newEmail);
    if (newEmail === req.user.email) throw new InputError('That is already your email address.');
    const user = await confirmPassword(req, req.body.password);
    if (await db.users.findOne({ email: newEmail })) return duplicate(res);
    await otp.issue(`email:${req.user.id}`, { to: newEmail, name: user.name, purpose: 'email', payload: { newEmail } });
    res.json({ ok: true, email: newEmail });
  });

  router.post('/email/confirm', async (req, res) => {
    const payload = await otp.check(`email:${req.user.id}`, v.code(req.body.code));
    try {
      await db.users.updateOne({ _id: req.user.id }, { $set: { email: payload.newEmail } });
    } catch (error) {
      if (error.code === 11000) return duplicate(res);
      throw error;
    }
    res.json({ ok: true, email: payload.newEmail });
  });

  router.post('/password', async (req, res) => {
    const newPassword = v.password(req.body.newPassword, 'New password');
    await confirmPassword(req, req.body.currentPassword);
    await db.users.updateOne({ _id: req.user.id }, { $set: { passwordHash: await hashPassword(newPassword) } });
    await sessions.destroyAll(req.user.id, req.sessionId);
    res.json({ ok: true });
  });

  router.delete('/posts', async (req, res) => {
    res.json({ ok: true, deleted: await deleteItemsOf(db, req.user.id) });
  });

  router.delete('/', async (req, res) => {
    await confirmPassword(req, req.body?.password);
    await deleteItemsOf(db, req.user.id);
    await db.sessions.deleteMany({ userId: req.user.id });
    await db.otps.deleteOne({ _id: `email:${req.user.id}` });
    await db.users.deleteOne({ _id: req.user.id });
    await sessions.destroy(req, res);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { accountRoutes };
