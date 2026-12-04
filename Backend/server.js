'use strict';
const crypto = require('node:crypto');
const { createApp } = require('./src/app');
const { connectDatabase } = require('./src/db');
const { createMailer } = require('./src/mailer');

function fail(message) {
  console.error(`Configuration error: ${message}`);
  process.exit(1);
}

async function main() {
  const production = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;
  // On a host such as Render the app must listen on all interfaces.
  const host = process.env.HOST || (production ? '0.0.0.0' : '127.0.0.1');

  if (!process.env.MONGO_URI) fail('MONGO_URI is not set. Copy .env.example to .env and fill it in.');
  let secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) {
    if (production) fail('JWT_SECRET must be set to a random string of at least 16 characters.');
    secret = crypto.randomBytes(32).toString('hex');
    console.warn('JWT_SECRET is missing or short; using a temporary one (fine for local testing).');
  }
  if (production && !process.env.BREVO_API_KEY) fail('BREVO_API_KEY is not set.');
  if (process.env.BREVO_API_KEY && !process.env.BREVO_SENDER_EMAIL) fail('BREVO_SENDER_EMAIL is not set.');

  const { db } = await connectDatabase(process.env.MONGO_URI, process.env.MONGO_DB || 'lostfound');
  const mailer = createMailer({
    apiKey: process.env.BREVO_API_KEY,
    senderEmail: process.env.BREVO_SENDER_EMAIL,
    production,
  });
  const app = createApp({ db, mailer, secret, production, trustProxy: Number(process.env.TRUST_PROXY) || 0 });

  app.listen(port, host, (error) => {
    if (error) throw error;
    console.log(`Campus Lost & Found running at http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`);
  });
}

main().catch((error) => {
  console.error('Could not start:', error.message);
  process.exit(1);
});
