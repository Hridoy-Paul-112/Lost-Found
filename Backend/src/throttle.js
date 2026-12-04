'use strict';
const { LockedError } = require('./errors');

const MAX_FAILS = 3;
const LOCK_SECONDS = 60;
const MEMORY_MS = 15 * 60 * 1000;

// Counts wrong attempts per key. The 3rd wrong attempt locks the key for 60 seconds.
function createThrottle(collection) {
  async function remaining(key) {
    const doc = await collection.findOne({ _id: key });
    if (!doc || !doc.lockUntil) return 0;
    const ms = doc.lockUntil.getTime() - Date.now();
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  // Throws if the key is currently locked.
  async function guard(key) {
    const seconds = await remaining(key);
    if (seconds > 0) throw new LockedError(seconds);
  }

  // Records one wrong attempt. Returns { locked, left }.
  async function fail(key) {
    const now = Date.now();
    await collection.updateOne(
      { _id: key },
      { $inc: { count: 1 }, $set: { expiresAt: new Date(now + MEMORY_MS) } },
      { upsert: true },
    );
    const doc = await collection.findOne({ _id: key });
    if (doc.count >= MAX_FAILS) {
      await collection.updateOne({ _id: key }, {
        $set: { count: 0, lockUntil: new Date(now + LOCK_SECONDS * 1000), expiresAt: new Date(now + LOCK_SECONDS * 1000 + MEMORY_MS) },
      });
      return { locked: true, left: 0 };
    }
    return { locked: false, left: MAX_FAILS - doc.count };
  }

  const clear = (key) => collection.deleteOne({ _id: key });

  return { remaining, guard, fail, clear, LOCK_SECONDS };
}

module.exports = { createThrottle, MAX_FAILS, LOCK_SECONDS };
