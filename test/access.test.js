const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { setup, signIn, employeeId, pool } = require('./helpers');

beforeEach(setup);
after(() => pool.end());

const person = { first_name: 'Test', last_name: 'Person', email: 'test.person@example.com', phone: '5555', department: 'Engineering', position: 'Developer', salary: 10000, hire_date: '2026-01-04', manager_id: null };

test('every private address needs a session', async () => {
  const guest = await signIn(null);
  for (const path of ['/auth/me', '/dashboard', '/employees', '/leave', '/documents', '/audit', '/employees/export.csv']) await guest.get(path).expect(401);
});

test('registration is closed: accounts come from HR', async () => {
  const guest = await signIn(null);
  await guest.post('/auth/register').send({ name: 'X', email: 'x@example.com', password: 'password1' }).expect(401);
});

test('salary is visible only to HR and the person', async () => {
  const [admin, manager, employee] = await Promise.all(['admin', 'manager', 'employee'].map((r) => signIn(`${r}@example.com`)));
  const [omar, priya] = [await employeeId('Omar'), await employeeId('Priya')];
  assert.equal((await admin.get(`/employees/${priya}`)).body.salary, 19000);
  assert.equal('salary' in (await manager.get(`/employees/${priya}`)).body, false);
  assert.equal('salary' in (await employee.get(`/employees/${priya}`)).body, false);
  assert.equal((await employee.get(`/employees/${omar}`)).body.salary, 14500);
  const list = (await manager.get('/employees?pageSize=100')).body.items;
  assert.equal(list.filter((e) => 'salary' in e).length, 1); // only their own
});

test('only HR can change employees, export them or read the audit log', async () => {
  for (const role of ['manager', 'employee']) {
    const client = await signIn(`${role}@example.com`);
    const id = await employeeId('Priya');
    await client.post('/employees').send(person).expect(403);
    await client.put(`/employees/${id}`).send(person).expect(403);
    await client.delete(`/employees/${id}`).expect(403);
    await client.get('/employees/export.csv').expect(403);
    await client.get('/employees?status=archived').expect(403);
    await client.get('/audit').expect(403);
    await client.post('/documents').send({}).expect(403);
  }
});

test('people see only their own documents', async () => {
  const employee = await signIn('employee@example.com');
  const omar = await employeeId('Omar');
  const { body } = await employee.get('/documents').expect(200);
  assert.ok(body.length > 0 && body.every((d) => d.employee_id === omar));
  await employee.get(`/documents?employee_id=${await employeeId('Lina')}`).expect(403);
});

test('a request without the app header is refused, which blocks cross-site forms', async () => {
  const response = await request(createApp()).post('/api/auth/login').send({ email: 'admin@example.com', password: 'demo12345' });
  assert.equal(response.status, 403);
});

test('the session cookie cannot be read by scripts and is not sent from other sites', async () => {
  const guest = await signIn(null);
  const { headers } = await guest.post('/auth/login').send({ email: 'admin@example.com', password: 'demo12345' }).expect(200);
  assert.match(headers['set-cookie'][0], /HttpOnly/);
  assert.match(headers['set-cookie'][0], /SameSite=Strict/);
});

test('archiving an employee ends their session at once and keeps the record', async () => {
  const admin = await signIn('admin@example.com');
  const employee = await signIn('employee@example.com');
  const omar = await employeeId('Omar');
  await admin.delete(`/employees/${omar}`).expect(204);
  await employee.get('/auth/me').expect(401);
  assert.equal((await admin.get('/employees?status=archived')).body.total, 1);
  await admin.post(`/employees/${omar}/restore`).expect(200);
});

test('forgot password gives the same answer for unknown emails', async () => {
  const guest = await signIn(null);
  const known = await guest.post('/auth/forgot-password').send({ email: 'admin@example.com' }).expect(200);
  const unknown = await guest.post('/auth/forgot-password').send({ email: 'nobody@example.com' }).expect(200);
  assert.deepEqual(known.body, unknown.body);
});

test('an invite link works once and is stored only as a hash', async () => {
  await pool.query('UPDATE users SET is_demo = false');
  const admin = await signIn('admin@example.com');
  const lina = await employeeId('Lina');
  const { body } = await admin.post(`/employees/${lina}/account`).send({ role: 'employee' }).expect(201);
  const token = body.link.split('token=')[1];
  assert.equal((await pool.query('SELECT 1 FROM users WHERE reset_token = $1', [token])).rowCount, 0);
  const guest = await signIn(null);
  await guest.post('/auth/reset-password').send({ token, password: 'new-password-1' }).expect(200);
  await guest.post('/auth/reset-password').send({ token, password: 'new-password-2' }).expect(400);
  await guest.post('/auth/login').send({ email: 'lina.castillo@example.com', password: 'new-password-1' }).expect(200);
});

test('changing a password signs out other devices', async () => {
  await pool.query('UPDATE users SET is_demo = false');
  const [laptop, phone] = [await signIn('employee@example.com'), await signIn('employee@example.com')];
  await laptop.post('/auth/change-password').send({ current_password: 'wrong', password: 'another-pass-1' }).expect(400);
  await laptop.post('/auth/change-password').send({ current_password: 'demo12345', password: 'another-pass-1' }).expect(200);
  await laptop.get('/auth/me').expect(200);
  await phone.get('/auth/me').expect(401);
});

test('demo accounts are shared, so passwords and roles cannot be changed', async () => {
  const admin = await signIn('admin@example.com');
  await admin.post('/auth/change-password').send({ current_password: 'demo12345', password: 'another-pass-1' }).expect(403);
  await admin.put(`/employees/${await employeeId('Omar')}/account`).send({ role: 'admin' }).expect(403);
});
