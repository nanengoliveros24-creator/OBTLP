/*
  An IT Administrator resetting a password stays signed in; the account
  whose password changed is signed out everywhere.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeClient } = require('./helpers');

const IT_EMAIL = 'it@test.edu';
const IT_PASS = 'ItPass#123';
let server;
before(async () => { server = await startServer({ env: { DEFAULT_IT_EMAIL: IT_EMAIL, DEFAULT_IT_PASSWORD: IT_PASS, OBTLP_DEADLINE_SWEEP: 'off' } }); });
after(async () => { if (server) await server.stop(); });

async function signIn(username, password) {
  const c = makeClient(server.baseUrl);
  const r = await c.post('/api/login', { username, password });
  assert.equal(r.status, 200);
  c.setToken(r.data.token);
  return { c, user: r.data.user };
}

test('resetting a faculty password keeps IT signed in and signs the faculty out', async () => {
  const { c: it } = await signIn(IT_EMAIL, IT_PASS);
  const created = await it.post('/api/users', { name: 'Reset Me', username: 'resetme@test.edu', email: 'resetme@test.edu', role: 'faculty', password: 'OldPass#123' });
  assert.equal(created.status, 201);
  const id = (created.data.user || created.data).id;
  const { c: fac } = await signIn('resetme@test.edu', 'OldPass#123');

  assert.equal((await it.post(`/api/users/${id}/password`, { newPassword: 'NewPass#456' })).status, 200);
  assert.equal((await it.get('/api/state')).status, 200, 'IT stays signed in');
  assert.equal((await fac.get('/api/state')).status, 401, 'faculty is signed out');
  assert.equal((await makeClient(server.baseUrl).post('/api/login', { username: 'resetme@test.edu', password: 'NewPass#456' })).status, 200);
});

test('IT resetting its own password does not sign out the current session', async () => {
  const { c: it, user } = await signIn(IT_EMAIL, IT_PASS);
  assert.equal((await it.post(`/api/users/${user.id}/password`, { newPassword: 'ItPass#456' })).status, 200);
  assert.equal((await it.get('/api/state')).status, 200);
});
