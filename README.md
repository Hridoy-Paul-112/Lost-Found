# Campus Lost & Found

Students post lost or found items, search the board and contact each other.
Node.js + Express, MongoDB Atlas, emails through Brevo. One server serves both the pages and the API.

## Features

- **Email OTP**: a 6-digit code (valid 10 minutes, single use) verifies new accounts, resets forgotten passwords and confirms a new email address.
- **3 wrong tries = 1 minute pause**: applies to login, OTP codes and password checks in Settings. The page shows a live countdown.
- New passwords need at least 6 characters with a letter, a number and a special character (a live checklist shows what is missing). They are stored as salted scrypt hashes.
- **Settings page**: edit name and student ID, change email (with code), change password, edit / resolve / delete your posts, delete all posts, delete your account.
- **Photos:** attach one photo to a post. The browser shrinks it to a small JPEG first (phone photos are several MB), and it is stored in MongoDB.
- **Smart matches:** each open post has a "Possible matches" button. The app compares category, title words, place and date with opposite-type posts, and emails the owners of matching posts (at most 3 emails per new post). Everyone can switch these emails off in Settings.
- Mobile-friendly pages; success messages fade out by themselves.
- Security: HttpOnly SameSite=Strict session cookie, CSRF token, strict CSP, rate limits, ownership checks on every post action.

## Run on your computer

1. Install Node.js 22.13 or newer.
2. Create a free MongoDB Atlas cluster, a database user, and under Network Access allow `0.0.0.0/0`.
3. Create a Brevo account, verify a sender email (Senders), and create an API key (SMTP & API).
4. ```bash
   cd Backend
   cp .env.example .env     # then edit .env
   npm install
   npm start
   ```
5. Open **http://localhost:5000** (the PORT in `.env`). Do not open the HTML files directly or with Live Server.

No Brevo key yet? Leave `BREVO_API_KEY` empty while developing: the code is printed in the terminal instead of being emailed. (Production refuses to start without it.)

## Deploy on Render

1. Push this project to GitHub (`.env` is ignored by git).
2. Render → New → **Blueprint** (uses `render.yaml`) or New → Web Service with
   Build `cd Backend && npm install`, Start `cd Backend && npm start`.
3. Add environment variables (`APP_URL` is optional; Render fills in its own address for the links in emails): `MONGO_URI`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `JWT_SECRET` (random, 16+ chars), `NODE_ENV=production`, `TRUST_PROXY=1`, `NODE_VERSION=22`.
4. Deploy, open the `.onrender.com` address, register and check your inbox.

Free Render services sleep after 15 minutes without visits; the first load afterwards takes about a minute. Data is safe because it lives in MongoDB Atlas, not on Render.

## Tests

```bash
cd Backend && npm test
```
The tests use a small in-memory stand-in for MongoDB, so they run without a database.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Could not start: ... bad auth` | Wrong DB user or password in `MONGO_URI`. |
| `Could not start: ... ENOTFOUND / timed out` | Atlas Network Access must allow `0.0.0.0/0`. |
| No email arrives | Check spam. In Brevo, the sender must be verified and the key must be a real `xkeysib-...` key. Render logs show `Email failed:` with Brevo's reason. |
| Register says "could not send the email" | Same as above. |
| A photo will not upload | Only images work. Photos are shrunk automatically; if it still fails, try a JPEG or PNG. |
| Page has no styling | You opened it with Live Server. Use http://localhost:5000. |
