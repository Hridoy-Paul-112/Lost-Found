'use strict';

// Deletes all posts of a user together with their photos. Returns how many posts were removed.
async function deleteItemsOf(db, userId) {
  const items = await db.items.find({ userId }, { projection: { _id: 1 } }).toArray();
  if (items.length) await db.images.deleteMany({ _id: { $in: items.map((item) => item._id) } });
  const { deletedCount } = await db.items.deleteMany({ userId });
  return deletedCount;
}

module.exports = { deleteItemsOf };
