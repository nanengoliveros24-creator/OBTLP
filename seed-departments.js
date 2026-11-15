/*
  The university's colleges, so each one is available for course templates
  and for assigning College Administrators (who then only see their own
  college's portfolios). Runs on every server start; only ADDS a college
  whose code is missing — never renames or removes one, so an IT
  Administrator can correct a name in "Departments & OBTLP Templates" and
  it stays corrected.
*/
const COLLEGES = [
  { code: 'CCS', name: 'College of Computing Studies' },
  { code: 'COED', name: 'College of Education' },
  { code: 'CAS', name: 'College of Arts and Sciences' },
  { code: 'CHAS', name: 'College of Health and Allied Sciences' },
  { code: 'COE', name: 'College of Engineering' },
  { code: 'CBAA', name: 'College of Business Administration and Accountancy' }
];

// Degree programs of each college (panel/adviser note: "all programs must be
// included"). Only ADDS a program that is missing from its college (matched
// by code or by name) — never renames or removes one. Programs that already
// exist (BSCS, BSIT and BSED from the official template seeds) are kept.
// Each new program starts without PEO / Student Outcomes; the IT
// Administrator fills those in under Departments & OBTLP Templates.
const PROGRAMS = {
  CCS: [
    { code: 'BSCS', name: 'Bachelor of Science in Computer Science' },
    { code: 'BSIT', name: 'Bachelor of Science in Information Technology' }
  ],
  COED: [
    { code: 'BEED', name: 'Bachelor of Elementary Education' },
    { code: 'BSED', name: 'Bachelor of Secondary Education' }
  ],
  CAS: [
    { code: 'BSPSY', name: 'Bachelor of Science in Psychology' }
  ],
  CHAS: [
    { code: 'BSN', name: 'Bachelor of Science in Nursing' }
  ],
  COE: [
    { code: 'BSCPE', name: 'Bachelor of Science in Computer Engineering' },
    { code: 'BSECE', name: 'Bachelor of Science in Electronics Engineering' },
    { code: 'BSIE', name: 'Bachelor of Science in Industrial Engineering' }
  ],
  CBAA: [
    { code: 'BSA', name: 'Bachelor of Science in Accountancy' },
    { code: 'BSBA-FM', name: 'Bachelor of Science in Business Administration major in Financial Management' },
    { code: 'BSBA-MM', name: 'Bachelor of Science in Business Administration major in Marketing Management' }
  ]
};

function applyPrograms(db, store) {
  if (!db.programs) db.programs = [];
  const added = [];
  Object.keys(PROGRAMS).forEach((deptCode) => {
    const dept = (db.departments || []).find((d) => String(d.code || '').toUpperCase() === deptCode);
    if (!dept) return;
    PROGRAMS[deptCode].forEach((p) => {
      const exists = db.programs.some((x) => x.departmentId === dept.id && (
        String(x.code || '').toUpperCase() === p.code || String(x.name || '').toLowerCase() === p.name.toLowerCase()));
      if (exists) return;
      db.programs.push({
        id: store.nextId('prog'), departmentId: dept.id, code: p.code, name: p.name,
        peoIntro: '', peo: [], studentOutcomes: [], createdAt: store.nowIso()
      });
      added.push(p.code);
    });
  });
  return added;
}

function applyDepartments(db, store) {
  if (!db.departments) db.departments = [];
  const added = [];
  COLLEGES.forEach((c) => {
    if (!db.departments.some((d) => String(d.code || '').toUpperCase() === c.code)) {
      db.departments.push({ id: store.nextId('dept'), code: c.code, name: c.name, createdAt: store.nowIso() });
      added.push(c.code);
    }
  });
  return added;
}

async function ensureDepartments(store) {
  try {
    const db = await store.readDb();
    const added = applyDepartments(db, store);
    const addedPrograms = applyPrograms(db, store);
    if (added.length || addedPrograms.length) {
      await store.writeDb(db);
      if (added.length) console.log(`[seed-departments] added ${added.join(', ')}`);
      if (addedPrograms.length) console.log(`[seed-departments] added programs ${addedPrograms.join(', ')}`);
    }
  } catch (err) {
    console.error('[seed-departments] failed:', err && err.message ? err.message : err);
  }
}

module.exports = { ensureDepartments, applyDepartments, applyPrograms, COLLEGES, PROGRAMS };
