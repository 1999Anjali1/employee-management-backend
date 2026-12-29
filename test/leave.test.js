const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, signIn, futureSunday, employeeId, pool, addDays, today } = require('./helpers');
const { workingDays } = require('../src/lib/dates');

beforeEach(setup);
after(() => pool.end());

const sunday = futureSunday();
const week = { type: 'annual', start_date: sunday, end_date: addDays(sunday, 6), reason: 'Holiday' };

test('Friday and Saturday do not count', () => {
  assert.equal(workingDays('2027-01-03', '2027-01-09'), 5); // Sunday to Saturday
  assert.equal(workingDays('2027-01-08', '2027-01-09'), 0);
});

test('request, approve, and the balance goes down', async () => {
  const [employee, manager] = [await signIn('employee@example.com'), await signIn('manager@example.com')];
  const { body: request } = await employee.post('/leave').send(week).expect(201);
  assert.equal(request.days, 5);
  assert.equal(request.status, 'pending');
  const waiting = (await manager.get('/leave?scope=team&status=pending')).body;
  assert.equal(waiting.items[0].id, request.id);
  assert.equal(waiting.items[0].can_decide, true);
  await manager.post(`/leave/${request.id}/decision`).send({ approve: true }).expect(200);
  const annual = (await employee.get(`/leave/balances?year=${sunday.slice(0, 4)}`)).body.find((b) => b.code === 'annual');
  assert.equal(annual.used, 5);
  assert.equal(annual.remaining, 16);
});

test('two approvers at the same moment: only one decision counts', async () => {
  const [employee, manager, admin] = [await signIn('employee@example.com'), await signIn('manager@example.com'), await signIn('admin@example.com')];
  const { body: request } = await employee.post('/leave').send(week);
  const results = await Promise.all([
    manager.post(`/leave/${request.id}/decision`).send({ approve: true }),
    admin.post(`/leave/${request.id}/decision`).send({ approve: false }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});

test('two requests at the same moment cannot spend the same days', async () => {
  const employee = await signIn('employee@example.com');
  const emergency = (offset) => ({ type: 'emergency', start_date: addDays(sunday, offset), end_date: addDays(sunday, offset + 3) }); // 4 of 5 days each
  const results = await Promise.all([employee.post('/leave').send(emergency(0)), employee.post('/leave').send(emergency(7))]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 400]);
});

test('nobody decides their own leave, and managers decide only for their team', async () => {
  const [admin, manager, finance, employee] = await Promise.all(['admin', 'manager', 'finance', 'employee'].map((r) => signIn(`${r}@example.com`)));
  const own = (await manager.post('/leave').send(week)).body;
  await manager.post(`/leave/${own.id}/decision`).send({ approve: true }).expect(403);
  const hrOwn = (await admin.post('/leave').send(week)).body;
  await admin.post(`/leave/${hrOwn.id}/decision`).send({ approve: true }).expect(403);
  const request = (await employee.post('/leave').send(week)).body;
  await finance.post(`/leave/${request.id}/decision`).send({ approve: true }).expect(404);
  await employee.post(`/leave/${request.id}/decision`).send({ approve: true }).expect(403);
});

test('wrong dates get a clear answer', async () => {
  const employee = await signIn('employee@example.com');
  const post = (data, status) => employee.post('/leave').send({ ...week, ...data }).expect(status);
  await post({ end_date: addDays(sunday, -1) }, 400);
  await post({ start_date: '2020-01-05', end_date: '2020-01-06' }, 400);
  await post({ start_date: addDays(sunday, 5), end_date: addDays(sunday, 6) }, 400); // weekend only
  const { body } = await post({ end_date: addDays(sunday, 60) }, 400);
  assert.match(body.error, /you have 21 days/);
  await post({}, 201);
  await post({ start_date: addDays(sunday, 2), end_date: addDays(sunday, 9) }, 409); // overlap
});

test('cancelling gives the days back', async () => {
  const employee = await signIn('employee@example.com');
  const { body } = await employee.post('/leave').send(week);
  await (await signIn('finance@example.com')).post(`/leave/${body.id}/cancel`).expect(404);
  assert.equal((await employee.post(`/leave/${body.id}/cancel`).expect(200)).body.status, 'cancelled');
  await employee.post(`/leave/${body.id}/cancel`).expect(409);
});

test('colleagues see that someone is away, but not that they are sick', async () => {
  await pool.query(`INSERT INTO leave_requests (employee_id, type, start_date, end_date, days, status) VALUES ($1, 'sick', $2, $2, 1, 'approved')`, [await employeeId('Lina'), today()]);
  const seen = async (role) => (await (await signIn(`${role}@example.com`)).get(`/leave/calendar?from=${today()}&to=${today()}`)).body[0].type_name;
  assert.equal(await seen('employee'), 'Away');
  assert.equal(await seen('finance'), 'Away');
  assert.equal(await seen('manager'), 'Sick leave');
  assert.equal(await seen('admin'), 'Sick leave');
});
