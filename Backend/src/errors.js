'use strict';

// Bad input from the user (HTTP 400).
class InputError extends Error {}

// Too many wrong attempts, or a cool-down is running (HTTP 429).
class LockedError extends Error {
  constructor(retryAfter, message) {
    super(message || `Too many wrong attempts. Try again in ${retryAfter} seconds.`);
    this.retryAfter = retryAfter;
  }
}

// The email provider (Brevo) refused or could not send (HTTP 502).
class MailError extends Error {}

module.exports = { InputError, LockedError, MailError };
