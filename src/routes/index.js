const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const { pool } = require('../db/pool');
const { authenticate, allow, requireAppHeader, startSession, endSession } = require('../middleware/auth');
const { z, check, isoDate, id, text, email, password } = require('../lib/validate');
const { badRequest } = require('../lib/errors');
const { today, daysBetween } = require('../lib/dates');
const config = require('../config');
const accounts = require('../services/accounts');
const audit = require('../services/audit');
const documents = require('../services/documents');
const employees = require('../services/employees');
const leave = require('../services/leave');
const { dashboard } = require('../services/dashboard');
const agent = require('../ai/agent');
const { parseResume } = require('../ai/resume');

const limit = (max, message, options) => rateLimit({ windowMs: 15 * 60000, limit: max, standardHeaders: true, legacyHeaders: false, message: { error: message }, ...options });
const page = { page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(10) };
const param = (req) => check(z.object({ id }), req.params).id;
const role = z.enum(['admin', 'manager', 'employee']);
const optional = (schema) => z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());

const Employee = z.object({
  first_name: text('First name', 60),
  last_name: text('Last name', 60),
  email,
  phone: text('Phone', 30),
  department: text('Department', 60),
  position: text('Job title', 80),
  salary: z.coerce.number({ error: 'Enter a salary.' }).min(0, 'Salary cannot be negative.').max(10000000, 'This salary is too high.'),
  hire_date: isoDate,
  manager_id: z.preprocess((v) => (v === '' ? null : v), id.nullable().default(null)),
});

const api = express.Router();
api.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
});
api.use(requireAppHeader);

// ---- Account (no session needed) ----
api.post('/auth/login', limit(20, 'Too many sign-in attempts. Please wait 15 minutes.', { skipSuccessfulRequests: true }), async (req, res) => {
  const data = check(z.object({ email, password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(200) }), req.body);
  const user = await accounts.signIn(data.email, data.password);
  startSession(res, user);
  res.json(accounts.present(user));
});
api.post('/auth/logout', (_req, res) => {
  endSession(res);
  res.status(204).end();
});
const linkLimit = limit(10, 'Too many requests. Please wait 15 minutes.');
api.post('/auth/forgot-password', linkLimit, async (req, res) => {
  const data = check(z.object({ email }), req.body);
  // Answer first and send afterwards, so the response time does not reveal whether the account exists.
  res.json({ message: 'If this email has an account, a link is on its way.' });
  accounts.forgotPassword(data.email).catch((err) => console.error('Password email failed:', err.message));
});
api.post('/auth/reset-password', linkLimit, async (req, res) => {
  const data = check(z.object({ token: z.string().min(1).max(200), password }), req.body);
  await accounts.resetPassword(data.token, data.password);
  res.json({ message: 'Your password was changed. You can sign in now.' });
});
api.get('/auth/options', (_req, res) => res.json({ demo: config.demoMode }));

// ---- Everything below needs a signed-in user ----
api.use(authenticate);
const admin = allow('admin');

api.get('/auth/me', (req, res) => res.json(accounts.present(req.user)));
api.post('/auth/change-password', async (req, res) => {
  const data = check(z.object({ current_password: z.string().min(1, 'Enter your current password.'), password }), req.body);
  startSession(res, await accounts.changePassword(req.user, data.current_password, data.password));
  res.json({ message: 'Password changed. Other devices were signed out.' });
});

api.get('/dashboard', async (req, res) => res.json(await dashboard(req.user)));

api.get('/employees', async (req, res) => {
  const Query = z.object({ q: optional(z.string().trim().max(80)), department: optional(z.string().max(60)), status: z.enum(['active', 'archived']).default('active'), sort: z.enum(['name', 'department', 'hire_date']).default('name'), ...page });
  res.json(await employees.list(req.user, check(Query, req.query)));
});
api.get('/employees/departments', async (_req, res) => res.json(await employees.departments()));
api.get('/employees/export.csv', admin, async (req, res) => {
  const { items } = await employees.list(req.user, { pageSize: 10000 });
  const columns = ['first_name', 'last_name', 'email', 'phone', 'department', 'position', 'manager_name', 'hire_date', 'salary'];
  // A leading = + - @ would run as a formula in Excel, so it gets an apostrophe.
  const cell = (value) => `"${String(value ?? '').replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`;
  await audit.record(pool, req.user, { action: 'exported', entity: 'employee', summary: `Exported ${items.length} employees to CSV` });
  res.type('text/csv').attachment('employees.csv').send(`\uFEFF${[columns, ...items.map((e) => columns.map((c) => e[c]))].map((r) => r.map(cell).join(',')).join('\r\n')}`);
});
api.get('/employees/salary-band', admin, async (req, res) => {
  res.json(await employees.salaryBand(check(z.object({ department: text('Department', 60), position: optional(z.string().trim().max(80)) }), req.query)));
});
api.get('/employees/:id', async (req, res) => res.json(await employees.get(req.user, param(req))));
api.post('/employees', admin, async (req, res) => res.status(201).json(await employees.create(req.user, check(Employee, req.body))));
api.put('/employees/:id', admin, async (req, res) => res.json(await employees.update(req.user, param(req), check(Employee, req.body))));
api.delete('/employees/:id', admin, async (req, res) => {
  await employees.setArchived(req.user, param(req), true);
  res.status(204).end();
});
api.post('/employees/:id/restore', admin, async (req, res) => {
  await employees.setArchived(req.user, param(req), false);
  res.json(await employees.get(req.user, param(req)));
});
api.post('/employees/:id/account', admin, async (req, res) => res.status(201).json(await accounts.invite(req.user, param(req), check(z.object({ role }), req.body).role)));
api.put('/employees/:id/account', admin, async (req, res) => {
  await accounts.changeRole(req.user, param(req), check(z.object({ role }), req.body).role);
  res.status(204).end();
});

const LeaveRequest = z.object({ type: z.enum(['annual', 'sick', 'emergency', 'unpaid'], { error: 'Choose a leave type.' }), start_date: isoDate, end_date: isoDate, reason: z.string().trim().max(300, 'Keep the reason under 300 characters.').default('') });
api.get('/leave', async (req, res) => {
  res.json(await leave.list(req.user, check(z.object({ scope: z.enum(['mine', 'team']).default('mine'), status: optional(z.enum(['pending', 'approved', 'rejected', 'cancelled'])), ...page }), req.query)));
});
api.get('/leave/types', async (_req, res) => res.json(await leave.types()));
api.get('/leave/balances', async (req, res) => {
  res.json(await leave.myBalances(req.user, check(z.object({ year: z.coerce.number().int().min(2000).max(2100).default(Number(today().slice(0, 4))) }), req.query).year));
});
api.get('/leave/calendar', async (req, res) => {
  const query = check(z.object({ from: isoDate, to: isoDate, department: optional(z.string().max(60)) }), req.query);
  if (daysBetween(query.from, query.to) > 92) throw badRequest('Choose at most three months.');
  res.json(await leave.calendar(req.user, query));
});
api.post('/leave/preview', async (req, res) => {
  if (!req.user.employee_id) throw badRequest('Your account is not linked to an employee record.');
  res.json(await leave.preview(pool, req.user.employee_id, check(LeaveRequest, req.body)));
});
api.post('/leave', async (req, res) => res.status(201).json(await leave.request(req.user, check(LeaveRequest, req.body))));
api.post('/leave/:id/decision', allow('admin', 'manager'), async (req, res) => {
  const data = check(z.object({ approve: z.boolean(), note: z.string().trim().max(300).default('') }), req.body);
  res.json(await leave.decide(req.user, param(req), data.approve, data.note));
});
api.post('/leave/:id/cancel', async (req, res) => res.json(await leave.cancel(req.user, param(req))));

api.get('/documents', async (req, res) => {
  res.json(await documents.list(req.user, check(z.object({ employee_id: optional(id), within: optional(z.coerce.number().int().min(0).max(3650)) }), req.query)));
});
api.post('/documents', admin, async (req, res) => {
  const Document = z.object({ employee_id: id, type: z.enum(Object.keys(documents.NAMES), { error: 'Choose a document type.' }), last_four: optional(z.string().trim().regex(/^[A-Za-z0-9]{4}$/, 'Enter only the last 4 characters.')), expiry_date: isoDate });
  res.status(201).json(await documents.save(req.user, check(Document, req.body)));
});
api.delete('/documents/:id', admin, async (req, res) => {
  await documents.remove(req.user, param(req));
  res.status(204).end();
});

api.get('/audit', admin, async (req, res) => {
  res.json(await audit.list(check(z.object({ entity: optional(z.enum(['employee', 'leave', 'document', 'account'])), ...page }), req.query)));
});

const aiLimit = limit(40, 'You have asked a lot of questions. Please wait a few minutes.', { keyGenerator: (req) => `user-${req.user.id}` });
api.post('/assistant/chat', aiLimit, async (req, res) => {
  const Chat = z.object({ messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(1500) })).min(1).max(12) });
  const { messages } = check(Chat, req.body);
  if (messages.at(-1).role !== 'user') throw badRequest('Ask a question first.');
  res.json(await agent.chat(req.user, messages));
});
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
api.post('/assistant/resume', admin, aiLimit, upload.single('resume'), async (req, res) => {
  if (!req.file || req.file.buffer.subarray(0, 5).toString() !== '%PDF-') throw badRequest('Please choose a PDF file.');
  res.json(await parseResume(req.file.buffer, await employees.departments()));
});

api.use((_req, res) => res.status(404).json({ error: 'This address does not exist.' }));

module.exports = api;
