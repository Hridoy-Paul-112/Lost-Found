'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMailer } = require('../src/mailer');
const { MailError } = require('../src/errors');

test('sends the code through the Brevo API with the key in a header', async () => {
  let call;
  const mailer = createMailer({
    apiKey: 'xkeysib-test', senderEmail: 'sender@example.com',
    fetchImpl: async (url, options) => { call = { url, options }; return { ok: true }; },
  });
  await mailer.sendOtp({ to: 'a@b.com', name: '<b>Eve</b>', code: '123456', purpose: 'register' });
  assert.equal(call.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(call.options.headers['api-key'], 'xkeysib-test');
  const body = JSON.parse(call.options.body);
  assert.equal(body.sender.email, 'sender@example.com');
  assert.equal(body.to[0].email, 'a@b.com');
  assert.match(body.htmlContent, /123456/);
  assert.ok(!body.htmlContent.includes('<b>Eve</b>'), 'name is HTML-escaped');
});

test('a Brevo refusal becomes a MailError', async () => {
  const mailer = createMailer({
    apiKey: 'bad', senderEmail: 's@example.com',
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => '{"message":"Key not found"}' }),
  });
  await assert.rejects(mailer.sendOtp({ to: 'a@b.com', name: 'A', code: '111111', purpose: 'reset' }), MailError);
});

test('production refuses to run without a key', async () => {
  const mailer = createMailer({ apiKey: '', senderEmail: 's@example.com', production: true });
  await assert.rejects(mailer.sendOtp({ to: 'a@b.com', name: 'A', code: '111111', purpose: 'email' }), MailError);
});
