'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { createSessions, sameOriginOnly } = require('./security');
const { InputError, LockedError, MailError } = require('./errors');
const { createThrottle } = require('./throttle');
const { createOtp } = require('./otp');
const { authRoutes } = require('./routes/auth');
const { accountRoutes } = require('./routes/account');
const { itemRoutes } = require('./routes/items');

const PUBLIC = path.join(__dirname, '..', '..', 'Frontend');

function createApp({ db, mailer, secret, production = false, trustProxy = 0, limitScale = 1, appUrl = '' }) {
  const app = express();
  const sessions = createSessions(db, production);
  const throttle = createThrottle(db.throttles);
  const otp = createOtp({ db, throttle, mailer, secret });
  const deps = { db, sessions, throttle, otp, limitScale };
  app.set('trust proxy', trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        ...(production ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: production,
    referrerPolicy: { policy: 'no-referrer' },
  }));

  // Used by the hosting platform to check that the app is alive (no login, no database).
  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  app.use(sessions.load);

  // Only the photo upload may be larger than a normal JSON request.
  const smallJson = express.json({ limit: '10kb' });
  const photoJson = express.json({ limit: '450kb' });
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); },
    sameOriginOnly, (req, res, next) => (/^\/items\/[^/]+\/image$/.test(req.path) ? photoJson : smallJson)(req, res, next));
  app.use('/api/auth', authRoutes(deps));
  app.use('/api/account', accountRoutes(deps));
  app.use('/api/items', itemRoutes({ db, limitScale, mailer, appUrl }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  const page = (file) => (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(PUBLIC, file));
  };
  // The server decides who sees which page.
  app.get(['/', '/index.html'], (req, res, next) => (req.user ? page('index.html')(req, res, next) : res.redirect('/login')));
  for (const name of ['login', 'register', 'verify', 'forgot']) {
    app.get([`/${name}`, `/${name}.html`], (req, res, next) => (req.user ? res.redirect('/') : page(`${name}.html`)(req, res, next)));
  }
  app.get(['/settings', '/settings.html'], (req, res, next) => (req.user ? page('settings.html')(req, res, next) : res.redirect('/login')));
  app.use('/css', express.static(path.join(PUBLIC, 'css')));
  app.use('/js', express.static(path.join(PUBLIC, 'js')));
  app.use((_req, res) => res.status(404).type('text').send('Not found'));

  app.use((error, _req, res, _next) => {
    if (error instanceof InputError) return res.status(400).json({ error: error.message });
    if (error instanceof LockedError) {
      res.set('Retry-After', String(error.retryAfter));
      return res.status(429).json({ error: error.message, retryAfter: error.retryAfter });
    }
    if (error instanceof MailError) {
      console.error('Email failed:', error.message);
      return res.status(502).json({ error: 'We could not send the email right now. Please try again in a moment.' });
    }
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'Invalid request.' });
    console.error(error);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}

module.exports = { createApp };
