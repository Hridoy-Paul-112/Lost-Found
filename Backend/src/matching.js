'use strict';

// Words that say little about which item it is.
const STOP = new Set(['the', 'and', 'for', 'with', 'has', 'have', 'was', 'were', 'this', 'that', 'from', 'near', 'lost', 'found', 'item', 'small', 'large', 'new', 'old', 'one', 'all', 'are', 'not', 'you', 'but', 'any', 'its', 'been', 'mine', 'his', 'her', 'who', 'what', 'where', 'when', 'left', 'last', 'day', 'inside', 'around', 'some', 'very', 'floor']);
const MIN_SCORE = 6;

const words = (text) => new Set((String(text).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((word) => !STOP.has(word)));

function overlap(a, b) {
  let count = 0;
  for (const word of a) if (b.has(word)) count += 1;
  return count;
}

// How likely two posts (one lost, one found) are the same object. 0 when the category differs
// or when neither the title nor the description has anything in common.
function score(a, b) {
  if (a.category !== b.category) return 0;
  const title = overlap(words(a.title), words(b.title));
  const place = overlap(words(a.location), words(b.location));
  const detail = Math.min(overlap(words(a.description), words(b.description)), 4);
  // Same place and day alone prove nothing: the items must also sound alike.
  if (title === 0 && detail < 2) return 0;
  const days = Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86400000;
  const near = days <= 3 ? 2 : days <= 14 ? 1 : 0;
  return 3 + title * 3 + place * 1.5 + detail * 0.5 + near;
}

// Open posts of the opposite type, by other people, that look like `item`. Best first.
async function findMatches(db, item, limit = 5) {
  const candidates = await db.items
    .find({ type: item.type === 'lost' ? 'found' : 'lost', status: 'open', category: item.category, userId: { $ne: item.userId } })
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();
  return candidates
    .map((candidate) => ({ item: candidate, score: score(item, candidate) }))
    .filter((match) => match.score >= MIN_SCORE)
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

// Emails the owners of matching posts (at most 3, one email each) unless they turned it off.
async function notifyMatches({ db, mailer, appUrl, item }) {
  const seen = new Set();
  let sent = 0;
  for (const { item: theirs } of await findMatches(db, item, 10)) {
    if (sent >= 3) break;
    const key = String(theirs.userId);
    if (seen.has(key)) continue;
    seen.add(key);
    const owner = await db.users.findOne({ _id: theirs.userId, verified: true });
    if (!owner || owner.notifyMatches === false) continue;
    try {
      await mailer.sendMatch({ to: owner.email, name: owner.name, mine: theirs, other: item, appUrl });
      sent += 1;
    } catch (error) {
      console.error('Match email failed:', error.message);
    }
  }
  return sent;
}

module.exports = { score, findMatches, notifyMatches, MIN_SCORE };
