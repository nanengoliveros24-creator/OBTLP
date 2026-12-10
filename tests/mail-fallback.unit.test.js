/*
  Email delivery: Brevo is tried twice on a temporary failure, then the
  backup service (Mailjet) if it is set up. fetch is replaced by a fake.
*/
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const realFetch = global.fetch;
let calls;
function fakeFetch(plan) {
  calls = [];
  global.fetch = async (url) => {
    const service = /mailjet/.test(url) ? 'mailjet' : 'brevo';
    calls.push(service);
    const next = plan[service].shift();
    if (next === 'network') throw new Error('ECONNRESET');
    return { ok: next < 300, status: next, text: async () => 'detail' };
  };
}
function freshMailer(env) {
  Object.assign(process.env, { MAIL_RETRY_DELAY_MS: '1', BREVO_API_KEY: 'k', MAIL_FROM: 'sender@test.edu', MAILJET_API_KEY: '', MAILJET_SECRET_KEY: '' }, env);
  delete require.cache[require.resolve('../mailer')];
  return require('../mailer');
}
const quiet = console.error;
beforeEach(() => { console.error = () => {}; console.warn = () => {}; });
afterEach(() => { global.fetch = realFetch; console.error = quiet; });

test('a temporary Brevo failure is retried once', async () => {
  const mailer = freshMailer({});
  fakeFetch({ brevo: [503, 201], mailjet: [] });
  await mailer.sendOtpEmail('a@test.edu', 'A', '123456', 5);
  assert.deepEqual(calls, ['brevo', 'brevo']);
});

test('a network error is retried too', async () => {
  const mailer = freshMailer({});
  fakeFetch({ brevo: ['network', 201], mailjet: [] });
  await mailer.sendOtpEmail('a@test.edu', 'A', '123456', 5);
  assert.deepEqual(calls, ['brevo', 'brevo']);
});

test('when Brevo refuses, the backup service sends it', async () => {
  const mailer = freshMailer({ MAILJET_API_KEY: 'mk', MAILJET_SECRET_KEY: 'ms' });
  fakeFetch({ brevo: [401], mailjet: [200] });
  await mailer.sendOtpEmail('a@test.edu', 'A', '123456', 5);
  assert.deepEqual(calls, ['brevo', 'mailjet'], 'no retry on 401; straight to the backup');
});

test('only when every service fails is an error raised', async () => {
  const mailer = freshMailer({ MAILJET_API_KEY: 'mk', MAILJET_SECRET_KEY: 'ms' });
  fakeFetch({ brevo: [500, 500], mailjet: [500, 500] });
  await assert.rejects(mailer.sendOtpEmail('a@test.edu', 'A', '123456', 5), (e) => e.status === 502);
  assert.deepEqual(calls, ['brevo', 'brevo', 'mailjet', 'mailjet']);
});

test('the backup service alone is enough to turn email on', () => {
  const mailer = freshMailer({ BREVO_API_KEY: '', MAILJET_API_KEY: 'mk', MAILJET_SECRET_KEY: 'ms' });
  assert.equal(mailer.configured(), true);
});
