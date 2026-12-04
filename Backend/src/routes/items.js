'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { requireUser } = require('../security');
const v = require('../validate');

const PAGE_SIZE = 9;

function itemRoutes(db, limitScale = 1) {
  const router = express.Router();
  router.use(requireUser);

  const postLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20 * limitScale,
    keyGenerator: (req) => String(req.user.id),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'You are posting too fast. Try again later.' },
  });

  function readFields(body) {
    return {
      type: v.oneOf(body.type, ['lost', 'found'], 'type'),
      title: v.text(body.title, 'Item name', 3, 80),
      category: v.oneOf(body.category, v.CATEGORIES, 'category'),
      location: v.text(body.location, 'Location', 2, 100),
      date: v.pastDate(body.date),
      description: v.text(body.description, 'Description', 10, 1000, { multiline: true }),
    };
  }

  // Contact details are shown for your own posts and for open posts of others.
  function present(item, owner, userId) {
    const mine = item.userId.equals(userId);
    return {
      id: String(item._id),
      type: item.type,
      title: item.title,
      category: item.category,
      location: item.location,
      date: item.date,
      description: item.description,
      status: item.status,
      createdAt: item.createdAt,
      mine,
      ownerName: owner ? owner.name : 'Deleted user',
      ownerEmail: owner && (mine || item.status === 'open') ? owner.email : null,
    };
  }

  async function withOwners(items, userId) {
    const ids = [...new Set(items.map((item) => String(item.userId)))].map((id) => items.find((item) => String(item.userId) === id).userId);
    const owners = new Map((await db.users.find({ _id: { $in: ids } }).toArray()).map((user) => [String(user._id), user]));
    return items.map((item) => present(item, owners.get(String(item.userId)), userId));
  }

  router.get('/stats', async (req, res) => {
    const [lost, found, resolved, mine] = await Promise.all([
      db.items.countDocuments({ type: 'lost', status: 'open' }),
      db.items.countDocuments({ type: 'found', status: 'open' }),
      db.items.countDocuments({ status: 'resolved' }),
      db.items.countDocuments({ userId: req.user.id }),
    ]);
    res.json({ stats: { lost, found, resolved, mine }, categories: v.CATEGORIES });
  });

  router.get('/', async (req, res) => {
    const and = [];
    if (req.query.mine === '1') and.push({ userId: req.user.id });
    if (req.query.type) and.push({ type: v.oneOf(req.query.type, ['lost', 'found'], 'type') });
    if (req.query.category) and.push({ category: v.oneOf(req.query.category, v.CATEGORIES, 'category') });
    if (req.query.status) and.push({ status: v.oneOf(req.query.status, ['open', 'resolved'], 'status') });
    if (req.query.q) {
      const term = v.escapeRegex(v.text(req.query.q, 'Search', 1, 80));
      and.push({ $or: ['title', 'description', 'location'].map((field) => ({ [field]: { $regex: term, $options: 'i' } })) });
    }
    const filter = and.length ? { $and: and } : {};
    const total = await db.items.countDocuments(filter);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), pages);
    const rows = await db.items.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();
    res.json({ items: await withOwners(rows, req.user.id), total, page, pages });
  });

  router.post('/', postLimit, async (req, res) => {
    const item = { ...readFields(req.body), userId: req.user.id, status: 'open', createdAt: new Date() };
    const { insertedId } = await db.items.insertOne(item);
    res.status(201).json({ id: String(insertedId) });
  });

  // Edit all fields of your own post.
  router.put('/:id', async (req, res) => {
    const _id = v.objectId(req.params.id);
    const fields = readFields(req.body);
    const result = _id && await db.items.updateOne({ _id, userId: req.user.id }, { $set: fields });
    if (!result || !result.matchedCount) return res.status(404).json({ error: 'Post not found.' });
    res.json({ ok: true });
  });

  router.patch('/:id', async (req, res) => {
    const _id = v.objectId(req.params.id);
    const status = v.oneOf(req.body.status, ['open', 'resolved'], 'status');
    const result = _id && await db.items.updateOne({ _id, userId: req.user.id }, { $set: { status } });
    if (!result || !result.matchedCount) return res.status(404).json({ error: 'Post not found.' });
    res.json({ ok: true });
  });

  router.delete('/:id', async (req, res) => {
    const _id = v.objectId(req.params.id);
    const result = _id && await db.items.deleteOne({ _id, userId: req.user.id });
    if (!result || !result.deletedCount) return res.status(404).json({ error: 'Post not found.' });
    res.json({ ok: true });
  });

  return router;
}

module.exports = { itemRoutes };
