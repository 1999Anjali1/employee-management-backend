const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, signIn, employeeId, pool } = require('./helpers');

beforeEach(setup);
after(() => pool.end());

const person = { first_name: 'Test', last_name: 'Person', email: 'Test.Person@example.com', phone: '5555', department: 'Engineering', position: 'Developer', salary: 10000, hire_date: '2026-01-04', manager_id: null };

test('create, update and audit', async () => {
  const admin = await signIn('admin@example.com');
  const { body } = await admin.post('/employees').send(person).expect(201);
  assert.equal(body.email, 'test.person@example.com');
  assert.equal(body.hire_date, '2026-01-04'); // no time zone shift
  await admin.put(`/employees/${body.id}`).send({ ...person, position: 'Lead', salary: 12000 }).expect(200);
  const [entry] = (await admin.get('/audit?entity=employee')).body.items;
  assert.deepEqual(entry.changes.position, { from: 'Developer', to: 'Lead' });
  assert.deepEqual(entry.changes.salary, { from: 'hidden', to: 'hidden' });
});

test('clear messages for wrong input', async () => {
  const admin = await signIn('admin@example.com');
  const { body } = await admin.post('/employees').send({ ...person, email: 'nope', hire_date: '2026-02-30' }).expect(400);
  assert.equal(body.fields.email, 'Enter a valid email address.');
  assert.equal(body.fields.hire_date, 'This date does not exist.');
  await admin.post('/employees').send({ ...person, email: 'omar.siddiqui@example.com' }).expect(409);
  await admin.get('/employees/abc').expect(400);
  await admin.get('/employees/999999').expect(404);
});

test('reporting lines cannot form a loop', async () => {
  const admin = await signIn('admin@example.com');
  const [daniel, priya] = [await employeeId('Daniel'), await employeeId('Priya')];
  const { manager_name: _n, account_role: _a, archived_at: _x, id: _i, ...current } = (await admin.get(`/employees/${daniel}`)).body;
  const { body } = await admin.put(`/employees/${daniel}`).send({ ...current, manager_id: priya }).expect(400);
  assert.match(body.error, /already reports/);
  await admin.put(`/employees/${daniel}`).send({ ...current, manager_id: daniel }).expect(400);
});

test('search and paging happen in the database', async () => {
  const admin = await signIn('admin@example.com');
  const first = (await admin.get('/employees?pageSize=5')).body;
  const second = (await admin.get('/employees?pageSize=5&page=2')).body;
  assert.equal(first.total, 18);
  assert.equal(first.items.length, 5);
  assert.equal(first.items.some((a) => second.items.some((b) => a.id === b.id)), false);
  assert.equal((await admin.get('/employees?q=priya menon')).body.total, 1);
  assert.equal((await admin.get('/employees?q=%25')).body.total, 0); // % is a letter here, not a wildcard
  assert.equal((await admin.get('/employees?department=Finance')).body.total, 3);
});

test('CSV export blocks spreadsheet formulas', async () => {
  const admin = await signIn('admin@example.com');
  await admin.post('/employees').send({ ...person, first_name: '=1+1' }).expect(201);
  const { text } = await admin.get('/employees/export.csv').expect(200);
  assert.match(text, /"'=1\+1"/);
});

test('salary band uses the job title, then the department', async () => {
  const admin = await signIn('admin@example.com');
  const band = (await admin.get('/employees/salary-band?department=Finance&position=Accountant')).body;
  assert.deepEqual(band, { people: 3, min: 11500, max: 24000, median: 12000, basis: 'department' });
});

test('saving a renewed document replaces the old one', async () => {
  const admin = await signIn('admin@example.com');
  const omar = await employeeId('Omar');
  await admin.post('/documents').send({ employee_id: omar, type: 'qid', last_four: '9999', expiry_date: '2030-01-01' }).expect(201);
  const qids = (await admin.get(`/documents?employee_id=${omar}`)).body.filter((d) => d.type === 'qid');
  assert.equal(qids.length, 1);
  assert.equal(qids[0].last_four, '9999');
  await admin.post('/documents').send({ employee_id: omar, type: 'qid', last_four: '28412345678', expiry_date: '2030-01-01' }).expect(400);
});

test('each role gets its own dashboard', async () => {
  const get = async (role) => (await (await signIn(`${role}@example.com`)).get('/dashboard').expect(200)).body;
  const [admin, manager, employee] = [await get('admin'), await get('manager'), await get('employee')];
  assert.equal(admin.totals.employees, 18);
  assert.equal(admin.by_department[0].name, 'Engineering');
  assert.equal(manager.team.length, 5);
  assert.equal('totals' in manager || 'expiring' in manager || 'pending' in employee, false);
});
