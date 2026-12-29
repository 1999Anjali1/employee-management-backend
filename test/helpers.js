process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/ems_test';
process.env.AI_API_KEY = '';
process.env.GROQ_API_KEY = '';
process.env.EMAIL_USER = '';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Tests delete all data, so the database name must contain "test".');

const request = require('supertest');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { migrate } = require('../src/db/migrate');
const { seedDemo, DEMO_PASSWORD } = require('../src/db/seed');
const { addDays, today, isWeekend } = require('../src/lib/dates');

const log = console.log;
async function setup() {
  console.log = () => {};
  await migrate();
  await seedDemo({ reset: true });
  // Start each test without leave, so results do not depend on today's date.
  await pool.query('DELETE FROM leave_requests');
  console.log = log;
}

/** A signed-in client that sends the header the real app sends. */
async function signIn(email, app = createApp()) {
  const agent = request.agent(app);
  const send = (method) => (path) => agent[method](`/api${path}`).set('X-Requested-With', 'ems-suite');
  const client = { get: send('get'), post: send('post'), put: send('put'), delete: send('delete') };
  if (email) await client.post('/auth/login').send({ email, password: DEMO_PASSWORD }).expect(200);
  return client;
}

/** The first Sunday that is far enough ahead and leaves room in the same year. */
function futureSunday() {
  let day = addDays(today(), 10);
  if (day.slice(5) > '12-01') day = `${Number(day.slice(0, 4)) + 1}-01-02`;
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0 || isWeekend(day)) day = addDays(day, 1);
  return day;
}

const employeeId = async (firstName) => (await pool.query('SELECT id FROM employees WHERE first_name = $1', [firstName])).rows[0].id;

module.exports = { setup, signIn, futureSunday, employeeId, pool, addDays, today };
