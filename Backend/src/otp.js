'use strict';
const crypto = require('node:crypto');
const { InputError, LockedError } = require('./errors');
const { MAX_FAILS } = require('./throttle');

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_SECONDS = 60;

// One-time codes: 6 digits, valid 10 minutes, stored only as a keyed hash, single use.
function createOtp({ db, throttle, mailer, secret }) {
  const hash = (code, key) => crypto.createHmac('sha256', secret).update(`${key}:${code}`).digest('hex');
  const throttleKey = (key) => `otp:${key}`;

  // Creates a code for `key` and emails it. Asking again within 60 seconds is refused.
  async function issue(key, { to, name, purpose, payload = null }) {
    const existing = await db.otps.findOne({ _id: key });
    if (existing) {
      const wait = Math.ceil((existing.createdAt.getTime() + RESEND_SECONDS * 1000 - Date.now()) / 1000);
      if (wait > 0) throw new LockedError(wait, `Please wait ${wait} seconds before asking for another code.`);
    }
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const now = Date.now();
    await db.otps.replaceOne(
      { _id: key },
      { _id: key, hash: hash(code, key), payload, createdAt: new Date(now), expiresAt: new Date(now + CODE_TTL_MS) },
      { upsert: true },
    );
    try {
      await mailer.sendOtp({ to, name, code, purpose });
    } catch (error) {
      await db.otps.deleteOne({ _id: key });
      throw error;
    }
  }

  // Checks a code. 3 wrong tries lock it for 60 seconds. Returns the stored payload.
  async function check(key, code) {
    const tKey = throttleKey(key);
    await throttle.guard(tKey);
    const doc = await db.otps.findOne({ _id: key });
    const expected = doc && doc.expiresAt.getTime() > Date.now() ? doc.hash : null;
    const actual = hash(code, key);
    const matches = expected !== null && crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
    // A used or expired code is treated like a wrong one, so the answer never reveals which emails exist.
    if (!matches) {
      const result = await throttle.fail(tKey);
      if (result.locked) throw new LockedError(throttle.LOCK_SECONDS, 'Too many wrong codes. Try again in 60 seconds.');
      throw new InputError(`Wrong or expired code. ${result.left} of ${MAX_FAILS} attempts left.`);
    }
    // Deleting is the single-use step: only one request can win it.
    const { deletedCount } = await db.otps.deleteOne({ _id: key, hash: doc.hash });
    if (!deletedCount) throw new InputError('Wrong or expired code.');
    await throttle.clear(tKey);
    return doc.payload;
  }

  return { issue, check };
}

module.exports = { createOtp };
