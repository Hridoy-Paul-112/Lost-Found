'use strict';
const { ObjectId } = require('mongodb');
const { InputError } = require('./errors');

const CATEGORIES = ['Electronics', 'ID & Cards', 'Bags', 'Books & Notes', 'Keys', 'Clothing', 'Accessories', 'Other'];

function text(value, label, min, max, { multiline = false } = {}) {
  if (typeof value !== 'string') throw new InputError(`${label} is required.`);
  const clean = value.normalize('NFC').trim();
  const forbidden = multiline ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/ : /[\u0000-\u001F\u007F]/;
  if (forbidden.test(clean)) throw new InputError(`${label} contains invalid characters.`);
  if (clean.length < min || clean.length > max) {
    throw new InputError(`${label} must be ${min} to ${max} characters.`);
  }
  return clean;
}

function email(value) {
  const clean = text(value, 'Email', 5, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new InputError('Enter a valid email address.');
  return clean;
}

const PASSWORD_HELP = 'Password must be 6 to 128 characters and include a letter, a number and a special character (for example ! @ # $).';

// Rules for NEW passwords (sign-up, reset, change). Login does not use this, so older passwords still work.
function password(value, label = 'Password') {
  const ok = typeof value === 'string'
    && value.length >= 6 && value.length <= 128
    && /\p{L}/u.test(value)
    && /\p{N}/u.test(value)
    && /[^\p{L}\p{N}\s]/u.test(value);
  if (!ok) throw new InputError(label === 'Password' ? PASSWORD_HELP : PASSWORD_HELP.replace('Password', label));
  return value;
}

function studentId(value) {
  const clean = text(value, 'Student ID', 3, 30);
  if (!/^[A-Za-z0-9\-/]+$/.test(clean)) {
    throw new InputError('Student ID may use letters, numbers, - and / only.');
  }
  return clean.toUpperCase();
}

function code(value) {
  const clean = typeof value === 'string' ? value.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(clean)) throw new InputError('Enter the 6-digit code.');
  return clean;
}

function oneOf(value, allowed, label) {
  if (!allowed.includes(value)) throw new InputError(`Choose a valid ${label}.`);
  return value;
}

function pastDate(value) {
  const valid = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const parsed = valid ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new InputError('Enter a valid date.');
  }
  // One day of slack covers time zones ahead of UTC.
  if (parsed.getTime() > Date.now() + 86400000 || value < '2000-01-01') {
    throw new InputError('The date cannot be in the future or before 2000.');
  }
  return value;
}

// Returns an ObjectId, or null when the text is not a valid id.
function objectId(value) {
  return typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value) ? new ObjectId(value) : null;
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { CATEGORIES, InputError, text, email, password, studentId, code, oneOf, pastDate, objectId, escapeRegex };
