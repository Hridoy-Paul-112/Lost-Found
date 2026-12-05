'use strict';
const { MongoClient } = require('mongodb');

function collections(database) {
  return {
    users: database.collection('users'),
    sessions: database.collection('sessions'),
    items: database.collection('items'),
    images: database.collection('images'),
    otps: database.collection('otps'),
    throttles: database.collection('throttles'),
  };
}

async function ensureIndexes(db) {
  await Promise.all([
    db.users.createIndex({ email: 1 }, { unique: true }),
    db.users.createIndex({ studentId: 1 }, { unique: true }),
    // Accounts that never verify their email are removed automatically (expireAt is unset on verify).
    db.users.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
    db.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.sessions.createIndex({ userId: 1 }),
    db.items.createIndex({ status: 1, type: 1, createdAt: -1 }),
    db.items.createIndex({ userId: 1, createdAt: -1 }),
    db.otps.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.throttles.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

async function connectDatabase(uri, dbName) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = collections(client.db(dbName));
  await ensureIndexes(db);
  return { db, close: () => client.close() };
}

module.exports = { connectDatabase, ensureIndexes };
