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

  const { db, close } = await connectDatabase(process.env.MONGO_URI, process.env.MONGO_DB || 'lostfound');
  const mailer = createMailer({
    apiKey: process.env.BREVO_API_KEY,
    senderEmail: process.env.BREVO_SENDER_EMAIL,
    production,
  });
  // Render provides RENDER_EXTERNAL_URL; set APP_URL yourself on other hosts. It is used for links in emails.
  const appUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '';
  const app = createApp({ db, mailer, secret, production, appUrl, trustProxy: Number(process.env.TRUST_PROXY) || 0 });

  const server = app.listen(port, host, (error) => {
    if (error) throw error;
    console.log(`Campus Lost & Found running at http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`);
  });

  // Hosts stop the app with SIGTERM on every deploy: finish open requests, then close the database.
  const stop = (signal) => {
    console.log(`${signal} received, shutting down.`);
    server.close(() => close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));

main().catch((error) => {
  console.error('Could not start:', error.message);
  process.exit(1);
});
