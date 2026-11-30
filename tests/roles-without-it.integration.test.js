/*
  Adviser's notes (Nov 2026): the IT Administrator role is removed. Its
  work is shared by the VPAA (university-wide), the Dean (own college's
  accounts, programs, deadlines, course templates) and the Department Chair
  (own college's templates). Review (Chair) and approval (Dean) are separate steps, and
  the VPAA gets a copy of every approved OBTLP.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeClient } = require('./helpers');
const { migrateItAccounts } = require('../seed-admin');

const MAIN_EMAIL = 'main@test.edu';
const MAIN_PASS = 'MainPass#123';
const PW = 'Role#Pass1';
let server;
let depts;
before(async () => {
  server = await startServer({ env: { DEFAULT_IT_EMAIL: MAIN_EMAIL, DEFAULT_IT_PASSWORD: MAIN_PASS, OBTLP_DEADLINE_SWEEP: 'off' } });
  depts = (await makeClient(server.baseUrl).get('/api/public/departments')).data;
});
after(async () => { if (server) await server.stop(); });

const deptId = (code) => depts.find((d) => d.code === code).id;

async function signIn(username, password) {
  const c = makeClient(server.baseUrl);
  const r = await c.post('/api/login', { username, password });
  assert.equal(r.status, 200, `sign-in as ${username}`);
  c.setToken(r.data.token);
  return { c, user: r.data.user };
}

test('old IT Administrator accounts become VPAA', () => {
  const store = { nextId: (p) => `${p}_1`, nowIso: () => new Date().toISOString() };
  const db = { users: [{ id: 'u1', username: 'old.it@test.edu', role: 'it' }, { id: 'u2', username: 'f@test.edu', role: 'faculty' }] };
  assert.equal(migrateItAccounts(db, store), 1);
  assert.equal(db.users[0].role, 'vpaa');
  assert.equal(db.users[1].role, 'faculty');
  assert.equal(migrateItAccounts(db, store), 0, 'safe to repeat');
});

test('the VPAA makes the Dean; the Dean makes the college\'s chair and faculty', async () => {
  const { c: vpaa, user } = await signIn(MAIN_EMAIL, MAIN_PASS);
  assert.equal(user.role, 'vpaa');
  assert.equal((await vpaa.post('/api/users', { name: 'IT Again', username: 'x.it@test.edu', role: 'it', password: PW })).status, 400, 'there is no IT role');
  assert.equal((await vpaa.post('/api/users', { name: 'CCS Dean', username: 'dean@test.edu', role: 'admin', departmentId: deptId('CCS'), password: PW })).status, 201);

  const { c: dean } = await signIn('dean@test.edu', PW);
  const chair = await dean.post('/api/users', { name: 'CCS Chair', username: 'chair@test.edu', role: 'chair', departmentId: deptId('COED'), password: PW });
  assert.equal(chair.status, 201);
  assert.equal(chair.data.departmentId, deptId('CCS'), 'always the Dean\'s own college');
  assert.equal((await dean.post('/api/users', { name: 'CCS Secretary', username: 'sec@test.edu', role: 'secretary', password: PW })).status, 400, 'no secretary role for now');
  const f = await dean.post('/api/users', { name: 'Teacher One', username: 'teacher@test.edu', role: 'faculty', departmentId: deptId('COED'), password: 'Secret#01' });
  assert.equal(f.status, 201);
  assert.equal(f.data.departmentId, deptId('CCS'));
  assert.equal((await dean.post('/api/users', { name: 'Another Dean', username: 'dean2@test.edu', role: 'admin', password: PW })).status, 403);
  assert.equal((await dean.post('/api/users', { name: 'A VPAA', username: 'vp2@test.edu', role: 'vpaa', password: PW })).status, 403);

  // The Dean sees only the college's accounts.
  const coedDean = await vpaa.post('/api/users', { name: 'COED Dean', username: 'coed.dean@test.edu', role: 'admin', departmentId: deptId('COED'), password: PW });
  const list = (await dean.get('/api/users')).data.map((u) => u.username);
  assert.ok(list.includes('chair@test.edu') && list.includes('teacher@test.edu'));
  assert.ok(!list.includes('coed.dean@test.edu') && !list.includes(MAIN_EMAIL));
  assert.equal((await dean.post(`/api/users/${coedDean.data.id}/password`, { newPassword: 'Hijack#123' })).status, 403);
});

test('the Department Chair keeps the college\'s templates; the Dean adds programs', async () => {
  const { c: chair } = await signIn('chair@test.edu', PW);
  const ct = await chair.post('/api/course-templates', { courseCode: 'IT900', courseTitle: 'Chair Course', departmentId: deptId('CCS'), courseCategory: 'specialized' });
  assert.equal(ct.status, 201);
  assert.equal((await chair.post('/api/course-templates', { courseCode: 'ED900', courseTitle: 'Not mine', departmentId: deptId('COED') })).status, 403);
  const ot = await chair.post('/api/obtlp-templates', { name: 'CCS Lab Form', sections: [{ key: 'courseInfo', type: 'keyvalueGrid', label: 'Course Information', fields: [] }] });
  assert.equal(ot.status, 201);
  assert.equal(ot.data.departmentId, deptId('CCS'), 'lands in the chair\'s college');
  const ge = (await chair.get('/api/obtlp-templates')).data.find((t) => t.code === 'GE-OBTLP-V1');
  assert.equal((await chair.put(`/api/obtlp-templates/${ge.id}`, { name: 'Changed' })).status, 403, 'university-wide forms are the VPAA\'s');
  assert.equal((await chair.post('/api/programs', { name: 'Bachelor of Science in Data Science' })).status, 403);

  const { c: dean } = await signIn('dean@test.edu', PW);
  assert.equal((await dean.post('/api/course-templates', { courseCode: 'IT901', courseTitle: 'Encoded by the Dean' })).status, 201);
  assert.equal((await dean.put('/api/settings', { systemName: 'X' })).status, 403, 'settings are the VPAA\'s');
  const prog = await dean.post('/api/programs', { name: 'Bachelor of Science in Data Science', departmentId: deptId('COED') });
  assert.equal(prog.status, 201);
  assert.equal(prog.data.departmentId, deptId('CCS'));
});

test('only the Dean (and the VPAA) set deadlines', async () => {
  const body = { academicYear: '2026-2027', semester: '1st Semester', dueDate: '2026-12-15' };
  const { c: chair } = await signIn('chair@test.edu', PW);
  assert.equal((await chair.post('/api/deadlines', body)).status, 403);
  const { c: dean } = await signIn('dean@test.edu', PW);
  const d = await dean.post('/api/deadlines', body);
  assert.equal(d.status, 201);
  assert.equal(d.data.departmentId, deptId('CCS'));
});

test('Chair reviews, Dean approves, VPAA gets a copy', async () => {
  const { c: fac } = await signIn('teacher@test.edu', 'Secret#01');
  const draft = await fac.post('/api/portfolios');
  await fac.put(`/api/portfolios/${draft.data.id}`, { courseCode: 'IT900', courseTitle: 'Chair Course', academicYear: '2026-2027', departmentId: deptId('CCS') });
  const sub = await fac.post(`/api/portfolios/${draft.data.id}/actions`, { action: 'submit' });
  assert.equal(sub.data.reviewStage, 'chair');

  const { c: early } = await signIn('dean@test.edu', PW);
  const seen = (await early.get('/api/state')).data.allPortfolios.find((p) => p.id === draft.data.id);
  assert.equal(seen.reviewStage, 'chair', 'the Dean sees it under review by the chair');
  assert.equal((await early.post(`/api/portfolios/${draft.data.id}/actions`, { action: 'approve' })).status, 403, 'and waits for the review');

  const { c: chair } = await signIn('chair@test.edu', PW);
  const reviewed = await chair.post(`/api/portfolios/${draft.data.id}/actions`, { action: 'approve' });
  assert.equal(reviewed.data.reviewStage, 'admin');
  const { c: dean } = await signIn('dean@test.edu', PW);
  const approved = await dean.post(`/api/portfolios/${draft.data.id}/actions`, { action: 'approve' });
  assert.equal(approved.data.status, 'Approved');

  const facTitles = (await fac.get('/api/state')).data.notifications.map((n) => n.title);
  assert.ok(facTitles.includes('Reviewed by the Department Chair'));
  const { c: vpaa } = await signIn(MAIN_EMAIL, MAIN_PASS);
  const copy = (await vpaa.get('/api/state')).data.notifications.find((n) => n.title === 'Copy of an Approved OBTLP' && n.portfolioId === draft.data.id);
  assert.ok(copy, 'the VPAA gets a copy');
});
