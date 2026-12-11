/*
  Several curricula per program (old one for the upper years, new one for
  incoming students), and course templates that follow them: a new course
  gets a template that needs content, a course in no active curriculum is
  phased out, and it comes back when it is used again.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeClient } = require('./helpers');

const PW = 'Role#Pass1';
let server; let chair; let bsit; let ccs;
before(async () => {
  server = await startServer({ env: { DEFAULT_IT_EMAIL: 'main@test.edu', DEFAULT_IT_PASSWORD: 'MainPass#123', OBTLP_DEADLINE_SWEEP: 'off' } });
  const login = async (u, p) => { const c = makeClient(server.baseUrl); const r = await c.post('/api/login', { username: u, password: p }); c.setToken(r.data.token); return c; };
  const vpaa = await login('main@test.edu', 'MainPass#123');
  ccs = (await vpaa.get('/api/departments')).data.find((d) => d.code === 'CCS');
  bsit = (await vpaa.get('/api/programs')).data.find((p) => p.code === 'BSIT' && p.departmentId === ccs.id);
  await vpaa.post('/api/users', { name: 'CCS Chair', username: 'chair@test.edu', role: 'chair', departmentId: ccs.id, password: PW });
  chair = await login('chair@test.edu', PW);
});
after(async () => { if (server) await server.stop(); });

const tplOf = async (code) => (await chair.get('/api/course-templates')).data.find((t) => t.courseCode === code && t.programId === bsit.id);
const row = (courseCode, yearLevel, semester, extra) => Object.assign({ courseCode, courseTitle: `${courseCode} title`, yearLevel, semester: semester || '1st Semester', units: '3', courseCategory: 'specialized' }, extra || {});

test('a new course in the plan of study gets a course template that needs content', async () => {
  const saved = await chair.put(`/api/programs/${bsit.id}/curriculum`, { curriculum: [row('ITNEW1', 1), row('ITNEW2', 2)] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.changes.added.map((a) => a.courseCode).sort(), ['ITNEW1', 'ITNEW2']);
  assert.equal(saved.data.curricula.length, 1);
  const t = await tplOf('ITNEW1');
  assert.equal(t.needsContent, true);
  const ccsForm = (await chair.get('/api/obtlp-templates')).data.find((x) => x.code === 'CCS-OBTLP-V1');
  assert.equal(t.obtlpTemplateId, ccsForm.id, 'uses the college\'s OBTLP form');
  assert.match(t.officialMeta.creditUnits, /3/);
  const notes = (await chair.get('/api/state')).data.notifications;
  assert.ok(notes.some((n) => n.title === 'New Course Needs Content' && n.kind === 'course-template'));

  // Saving the content clears "needs content".
  const upd = await chair.put(`/api/course-templates/${t.id}`, { description: 'About this course.' });
  assert.equal(upd.data.needsContent, undefined);
});

test('a preview says what would change without changing anything', async () => {
  const prog = (await chair.get('/api/programs')).data.find((p) => p.id === bsit.id);
  const cid = prog.curricula[0].id;
  const preview = await chair.put(`/api/programs/${bsit.id}/curricula/${cid}`, { courses: [row('ITNEW1', 1)], dryRun: true });
  assert.equal(preview.data.dryRun, true);
  assert.deepEqual(preview.data.changes.phasedOut.map((a) => a.courseCode), ['ITNEW2']);
  assert.equal((await tplOf('ITNEW2')).phasedOut, undefined, 'nothing changed yet');
});

test('a removed course stays while another active curriculum still has it', async () => {
  const prog = (await chair.get('/api/programs')).data.find((p) => p.id === bsit.id);
  const oldId = prog.curricula[0].id;
  await chair.put(`/api/programs/${bsit.id}/curricula/${oldId}`, { name: 'BSIT Curriculum 2022', effectiveYear: '2022-2023' });
  const made = await chair.post(`/api/programs/${bsit.id}/curricula`, { name: 'BSIT Curriculum 2026', effectiveYear: '2026-2027', copyFromId: oldId });
  assert.equal(made.status, 201);
  const newId = made.data.curriculumId;
  assert.equal(made.data.curricula.find((c) => c.id === newId).courses.length, 2, 'copied');

  // The new curriculum drops ITNEW2 and adds ITNEW3.
  const r = await chair.put(`/api/programs/${bsit.id}/curricula/${newId}`, { courses: [row('ITNEW1', 1), row('ITNEW3', 2)] });
  assert.deepEqual(r.data.changes.added.map((a) => a.courseCode), ['ITNEW3']);
  assert.deepEqual(r.data.changes.phasedOut, [], 'the 2022 curriculum still uses ITNEW2');

  // Coverage per curriculum.
  const cov = await chair.get(`/api/curriculum/coverage?programId=${bsit.id}&curriculumId=${newId}`);
  assert.deepEqual(cov.data.rows.map((x) => x.courseCode).sort(), ['ITNEW1', 'ITNEW3']);

  // Retiring the old curriculum phases ITNEW2 out...
  const retired = await chair.put(`/api/programs/${bsit.id}/curricula/${oldId}`, { status: 'retired' });
  assert.deepEqual(retired.data.changes.phasedOut.map((a) => a.courseCode), ['ITNEW2']);
  assert.equal((await tplOf('ITNEW2')).phasedOut, true);
  assert.ok(!retired.data.curriculum.some((x) => x.courseCode === 'ITNEW2'), 'only active curricula count');

  // ...and using it again brings it back, content and all.
  const back = await chair.put(`/api/programs/${bsit.id}/curricula/${oldId}`, { status: 'active' });
  assert.deepEqual(back.data.changes.reactivated.map((a) => a.courseCode), ['ITNEW2']);
  assert.equal((await tplOf('ITNEW2')).phasedOut, undefined);
});

test('a course another program already has starts from that content', async () => {
  const donor = (await chair.get('/api/course-templates')).data.find((t) => t.courseCode === 'CCS101' && t.departmentId === ccs.id && t.programId !== bsit.id);
  assert.ok(donor, 'seeded CCS101 exists in another CCS program');
  const prog = (await chair.get('/api/programs')).data.find((p) => p.id === bsit.id);
  const cid = prog.curricula.find((c) => c.name === 'BSIT Curriculum 2026').id;
  const r = await chair.put(`/api/programs/${bsit.id}/curricula/${cid}`, { courses: [row('ITNEW1', 1), row('ITNEW3', 2), row('CCS101', 1)] });
  const added = r.data.changes.added.find((a) => a.courseCode === 'CCS101');
  assert.ok(added && added.copiedFrom, 'copied');
  const t = await tplOf('CCS101');
  assert.equal(t.needsContent, undefined);
  assert.equal(t.description, donor.description);
  assert.equal(t.copiedFromId, donor.id);
});

test('a faculty member cannot change curricula', async () => {
  const c = makeClient(server.baseUrl);
  await c.post('/api/register', { name: 'Fac', username: 'fac@test.edu', password: 'Secret#01', confirmPassword: 'Secret#01', departmentId: 'CCS' });
  const r = await c.post('/api/login', { username: 'fac@test.edu', password: 'Secret#01' });
  c.setToken(r.data.token);
  assert.equal((await c.post(`/api/programs/${bsit.id}/curricula`, { name: 'X' })).status, 403);
});
