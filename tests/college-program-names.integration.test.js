/*
  Adviser's notes (Oct 2026): full college and program names instead of
  codes, one "College / Program" box instead of separate Department,
  Program and OBTLP Template boxes, and every program of the six colleges
  in the system.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeClient } = require('./helpers');

const IT_EMAIL = 'it@test.edu';
const IT_PASS = 'ItPass#123';
let server;
before(async () => { server = await startServer({ env: { DEFAULT_IT_EMAIL: IT_EMAIL, DEFAULT_IT_PASSWORD: IT_PASS, OBTLP_DEADLINE_SWEEP: 'off' } }); });
after(async () => { if (server) await server.stop(); });

async function signInIt() {
  const c = makeClient(server.baseUrl);
  const r = await c.post('/api/login', { username: IT_EMAIL, password: IT_PASS });
  assert.equal(r.status, 200);
  c.setToken(r.data.token);
  return c;
}

test('every college has its programs seeded', async () => {
  const it = await signInIt();
  const depts = (await it.get('/api/departments')).data;
  const progs = (await it.get('/api/programs')).data;
  const namesOf = (code) => {
    const d = depts.find((x) => x.code === code);
    return progs.filter((p) => p.departmentId === d.id).map((p) => p.name);
  };
  assert.ok(namesOf('CCS').includes('Bachelor of Science in Information Technology'));
  assert.deepEqual(namesOf('COED').sort(), ['Bachelor of Elementary Education', 'Bachelor of Secondary Education']);
  assert.ok(namesOf('CAS').includes('Bachelor of Science in Psychology'));
  assert.ok(namesOf('CHAS').includes('Bachelor of Science in Nursing'));
  assert.equal(namesOf('COE').length, 3);
  assert.equal(namesOf('CBAA').length, 3);
  // No program is called just "COED".
  assert.ok(!progs.some((p) => p.code === 'COED'));
});

test('a college and a program can be added by name only (code made internally)', async () => {
  const it = await signInIt();
  const d = await it.post('/api/departments', { name: 'College of Hospitality Management' });
  assert.equal(d.status, 201);
  assert.equal(d.data.code, 'CHM');
  const dup = await it.post('/api/departments', { name: 'College of Hospitality Management' });
  assert.equal(dup.status, 409);
  const p = await it.post('/api/programs', { departmentId: d.data.id, name: 'Bachelor of Science in Hospitality Management' });
  assert.equal(p.status, 201);
  assert.equal(p.data.code, 'BSHM');
  const tpl = await it.post('/api/obtlp-templates', {
    name: 'College of Hospitality Management – Official Form',
    departmentId: d.data.id,
    sections: [{ key: 'courseInfo', type: 'keyvalueGrid', label: 'Course Information', fields: [] }]
  });
  assert.equal(tpl.status, 201);
  assert.ok(tpl.data.code, 'template gets an internal code');
});

test('a course template follows the OBTLP template of its college / program and course type', async () => {
  const it = await signInIt();
  const depts = (await it.get('/api/departments')).data;
  const progs = (await it.get('/api/programs')).data;
  const tpls = (await it.get('/api/obtlp-templates')).data;
  const ccs = depts.find((d) => d.code === 'CCS');
  const bsit = progs.find((p) => p.code === 'BSIT' && p.departmentId === ccs.id);
  const ccsForm = tpls.find((t) => t.code === 'CCS-OBTLP-V1');
  const geForm = tpls.find((t) => t.code === 'GE-OBTLP-V1');
  assert.ok(!/CCS OBTLP/.test(ccsForm.name), 'template name has no code');

  const major = await it.post('/api/course-templates', { courseCode: 'IT999', courseTitle: 'Test Major', departmentId: ccs.id, programId: bsit.id, courseCategory: 'specialized' });
  assert.equal(major.status, 201);
  assert.equal(major.data.obtlpTemplateId, ccsForm.id);

  const ge = await it.post('/api/course-templates', { courseCode: 'GE999', courseTitle: 'Test GE', departmentId: ccs.id, programId: bsit.id, courseCategory: 'gened' });
  assert.equal(ge.data.obtlpTemplateId, geForm.id);

  // Changing the course type moves it to the matching template.
  const upd = await it.put(`/api/course-templates/${major.data.id}`, { departmentId: ccs.id, programId: bsit.id, courseCategory: 'gened' });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.obtlpTemplateId, geForm.id);
});
