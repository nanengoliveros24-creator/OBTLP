/*
  Backup sign-in codes: when the sign-in code can't be emailed, a user can
  sign in with one of the one-time codes saved from Profile.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeClient } = require('./helpers');

let server;
let broken;
before(async () => {
  server = await startServer({ mfa: true });
  // Email "configured" but unreachable, as during an outage.
  broken = await startServer({ mfa: true, env: { MFA_DEV_LOG: '', BREVO_API_KEY: 'x', MAIL_FROM: 'sender@test.edu', BREVO_API_URL: 'http://127.0.0.1:9/send', MAIL_RETRY_DELAY_MS: '5' } });
});
after(async () => { if (server) await server.stop(); if (broken) await broken.stop(); });

async function codeFor(email) {
  const re = new RegExp(`${email.replace(/[.]/g, '\\.')}: (\\d{6})`, 'g');
  for (let i = 0; i < 40; i++) {
    const all = [...server.output().matchAll(re)];
    if (all.length) return all[all.length - 1][1];
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

test('backup codes: made in Profile, each works once in place of the emailed code', async () => {
  const c = makeClient(server.baseUrl);
  await c.post('/api/register', { name: 'Backup User', username: 'backup.user@test.edu', password: 'Secret#01', confirmPassword: 'Secret#01', departmentId: 'CCS' });
  const s1 = await c.post('/api/login', { username: 'backup.user@test.edu', password: 'Secret#01' });
  assert.equal(s1.data.hasBackupCodes, false);
  const ok = await c.post('/api/login/verify', { challengeId: s1.data.challengeId, code: await codeFor('backup.user@test.edu') });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.backupCodesLeft, 0);
  c.setToken(ok.data.token);

  assert.equal((await c.get('/api/me/backup-codes')).data.total, 0);
  const made = await c.post('/api/me/backup-codes');
  assert.equal(made.data.codes.length, 10);
  assert.match(made.data.codes[0], /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const info = (await c.get('/api/me/backup-codes')).data;
  assert.equal(info.left, 10);
  assert.ok(!JSON.stringify(info).includes(made.data.codes[0]), 'codes are not shown again');

  // Sign in with a backup code (lower case and no dash is fine).
  const c2 = makeClient(server.baseUrl);
  const s2 = await c2.post('/api/login', { username: 'backup.user@test.edu', password: 'Secret#01' });
  assert.equal(s2.data.hasBackupCodes, true);
  const typed = made.data.codes[0].replace('-', '').toLowerCase();
  const viaBackup = await c2.post('/api/login/verify', { challengeId: s2.data.challengeId, code: typed });
  assert.equal(viaBackup.status, 200);
  assert.equal(viaBackup.data.backupCodesLeft, 9);

  // The same code doesn't work twice.
  const s3 = await c2.post('/api/login', { username: 'backup.user@test.edu', password: 'Secret#01' });
  const again = await c2.post('/api/login/verify', { challengeId: s3.data.challengeId, code: made.data.codes[0] });
  assert.equal(again.status, 400);
  assert.match(again.data.error, /backup code/i);

  // Making new codes retires the old ones.
  const fresh = await c.post('/api/me/backup-codes');
  const old = await c2.post('/api/login/verify', { challengeId: s3.data.challengeId, code: made.data.codes[1] });
  assert.equal(old.status, 400);
  const neu = await c2.post('/api/login/verify', { challengeId: s3.data.challengeId, code: fresh.data.codes[1] });
  assert.equal(neu.status, 200);
});

test('when the email can\'t be sent, sign-in stays open for a backup code', async () => {
  const c = makeClient(broken.baseUrl);
  await c.post('/api/register', { name: 'Outage User', username: 'outage@test.edu', password: 'Secret#01', confirmPassword: 'Secret#01', departmentId: 'CCS' });
  const s = await c.post('/api/login', { username: 'outage@test.edu', password: 'Secret#01' });
  assert.equal(s.status, 200, 'no longer an error page');
  assert.equal(s.data.mfaRequired, true);
  assert.equal(s.data.emailFailed, true);
  assert.ok(s.data.challengeId);
  const bad = await c.post('/api/login/verify', { challengeId: s.data.challengeId, code: 'ABCD-EFGH' });
  assert.equal(bad.status, 400);
});
