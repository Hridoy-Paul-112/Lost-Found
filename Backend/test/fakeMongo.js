'use strict';
// Tiny in-memory stand-in for the parts of the MongoDB driver this app uses. Tests only.
const { ObjectId } = require('mongodb');
const sift = require('sift').default || require('sift');

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]));
  return value;
}

const rank = (value) => (value instanceof Date ? value.getTime() : value instanceof ObjectId ? value.toHexString() : value);

class Collection {
  constructor() {
    this.docs = [];
    this.unique = [];
  }

  async createIndex(spec, options = {}) {
    if (options.unique) this.unique.push(Object.keys(spec)[0]);
  }

  checkUnique(doc, ignoreId) {
    for (const field of this.unique) {
      if (doc[field] === undefined) continue;
      if (this.docs.some((other) => String(other._id) !== String(ignoreId) && other[field] === doc[field])) {
        throw Object.assign(new Error(`E11000 duplicate key: ${field}`), { code: 11000 });
      }
    }
  }

  async insertOne(doc) {
    const copy = clone(doc);
    if (copy._id === undefined) copy._id = new ObjectId();
    this.checkUnique(copy, copy._id);
    if (this.docs.some((other) => String(other._id) === String(copy._id))) throw Object.assign(new Error('E11000 duplicate _id'), { code: 11000 });
    this.docs.push(copy);
    return { insertedId: copy._id };
  }

  match(filter) { return this.docs.filter(sift(filter || {})); }

  async findOne(filter) {
    const found = this.match(filter)[0];
    return found ? clone(found) : null;
  }

  find(filter) {
    let rows = this.match(filter).map(clone);
    const cursor = {
      sort(spec) {
        const [[field, dir]] = Object.entries(spec);
        const keys = Object.entries(spec);
        rows.sort((a, b) => {
          for (const [key, direction] of keys) {
            const x = rank(a[key]);
            const y = rank(b[key]);
            if (x < y) return -direction;
            if (x > y) return direction;
          }
          return 0;
        });
        void field; void dir;
        return cursor;
      },
      skip(n) { rows = rows.slice(n); return cursor; },
      limit(n) { rows = rows.slice(0, n); return cursor; },
      async toArray() { return rows; },
    };
    return cursor;
  }

  async countDocuments(filter) { return this.match(filter).length; }

  apply(doc, update) {
    for (const [key, value] of Object.entries(update.$set || {})) doc[key] = clone(value);
    for (const [key, value] of Object.entries(update.$inc || {})) doc[key] = (doc[key] || 0) + value;
    for (const key of Object.keys(update.$unset || {})) delete doc[key];
  }

  async updateOne(filter, update, { upsert = false } = {}) {
    const found = this.match(filter)[0];
    if (found) {
      const next = clone(found);
      this.apply(next, update);
      this.checkUnique(next, found._id);
      Object.assign(found, next);
      for (const key of Object.keys(found)) if (!(key in next)) delete found[key];
      return { matchedCount: 1, modifiedCount: 1 };
    }
    if (!upsert) return { matchedCount: 0, modifiedCount: 0 };
    const doc = {};
    for (const [key, value] of Object.entries(filter)) if (!key.startsWith('$') && (typeof value !== 'object' || value instanceof ObjectId)) doc[key] = value;
    this.apply(doc, update);
    await this.insertOne(doc);
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
  }

  async replaceOne(filter, doc, { upsert = false } = {}) {
    const index = this.docs.findIndex((row) => this.match(filter).includes(row));
    if (index >= 0) {
      this.docs[index] = { ...clone(doc), _id: this.docs[index]._id };
      return { matchedCount: 1 };
    }
    if (upsert) await this.insertOne(doc);
    return { matchedCount: 0 };
  }

  async deleteOne(filter) {
    const found = this.match(filter)[0];
    if (found) this.docs.splice(this.docs.indexOf(found), 1);
    return { deletedCount: found ? 1 : 0 };
  }

  async deleteMany(filter) {
    const found = this.match(filter);
    this.docs = this.docs.filter((row) => !found.includes(row));
    return { deletedCount: found.length };
  }
}

function createFakeDb() {
  return { users: new Collection(), sessions: new Collection(), items: new Collection(), images: new Collection(), otps: new Collection(), throttles: new Collection() };
}

module.exports = { createFakeDb };
