const { pool } = require('../db/pool');
const { z, isoDate, id } = require('../lib/validate');
const { badRequest } = require('../lib/errors');
const employees = require('../services/employees');
const leave = require('../services/leave');
const documents = require('../services/documents');

const ALL = ['admin', 'manager', 'employee'];
const leaveType = z.enum(['annual', 'sick', 'emergency', 'unpaid']);

/**
 * What the agent can do. Every tool runs as the signed-in user and calls the same services as the screens,
 * so the agent can never see or do more than that person could by clicking.
 * Tools that change something only return a proposal. The user confirms it in the app.
 */
const tools = {
  find_people: {
    roles: ALL,
    description: 'Search the staff directory by name, job title or department. Returns each person\'s job title, department, manager and joining date, so it also answers who joined first (longest-serving) or most recently.',
    schema: z.object({ q: z.string().max(80).optional(), department: z.string().max(80).optional(), sort: z.enum(['name', 'longest_serving', 'newest']).default('name') }),
    step: 'Searched the staff directory',
    run: async (user, args) => {
      const { items, total } = await employees.list(user, { ...args, sort: { name: 'name', longest_serving: 'hire_date_first', newest: 'hire_date' }[args.sort], pageSize: 15 });
      return { total, people: items.map((e) => ({ id: e.id, name: employees.fullName(e), position: e.position, department: e.department, manager: e.manager_name, joined: e.hire_date })) };
    },
  },
  count_people: {
    roles: ALL,
    description: 'Number of current employees, in total and by department.',
    schema: z.object({}),
    step: 'Counted people by department',
    run: async () => {
      const { rows } = await pool.query('SELECT department, count(*) AS people FROM employees WHERE archived_at IS NULL GROUP BY 1 ORDER BY 2 DESC, 1');
      return { total: rows.reduce((sum, r) => sum + r.people, 0), departments: rows };
    },
  },
  who_is_away: {
    roles: ALL,
    description: 'Approved leave between two dates, optionally for one department.',
    schema: z.object({ from: isoDate, to: isoDate, department: z.string().max(80).optional() }),
    step: 'Checked the leave calendar',
    run: async (user, args) => {
      const rows = await leave.calendar(user, args);
      return { from: args.from, to: args.to, away: rows.slice(0, 30).map((r) => ({ name: r.employee_name, department: r.department, from: r.start_date, to: r.end_date, type: r.type_name })) };
    },
  },
  my_leave_balance: {
    roles: ALL,
    description: "The signed-in user's own leave balance this year.",
    schema: z.object({}),
    step: 'Checked your leave balance',
    run: async (user) => ({ balances: await leave.myBalances(user) }),
  },
  pending_requests: {
    roles: ['admin', 'manager'],
    description: 'Leave requests that are waiting for a decision by the signed-in user.',
    schema: z.object({}),
    step: 'Looked up requests waiting for you',
    run: async (user) => {
      const { items, total } = await leave.list(user, { scope: 'team', status: 'pending', pageSize: 15 });
      return { total, requests: items.map((r) => ({ id: r.id, name: r.employee_name, type: r.type_name, from: r.start_date, to: r.end_date, days: r.days })) };
    },
  },
  expiring_documents: {
    roles: ALL,
    description: 'Documents (QID, passport, visa, health card, contract) that expire within a number of days or already expired. HR gets everyone, others only their own.',
    schema: z.object({ within_days: z.number().int().min(1).max(365).default(60) }),
    step: 'Checked document expiry dates',
    run: async (user, args) => {
      const rows = await documents.list(user, { within: args.within_days });
      return { within_days: args.within_days, total: rows.length, documents: rows.slice(0, 20).map((d) => ({ name: d.employee_name, document: d.type_name, expires: d.expiry_date, days_left: d.days_left })) };
    },
  },
  salary_summary: {
    roles: ['admin'],
    description: 'Average and range of salaries by department. The figures are shown to the user directly and are not returned to you.',
    schema: z.object({}),
    step: 'Calculated the salary summary',
    private: true, // Never sent to the AI provider: the server writes this answer itself.
    run: async () => {
      const { rows } = await pool.query(
        `SELECT department, count(*) AS people, round(avg(salary)) AS average, min(salary) AS min, max(salary) AS max
           FROM employees WHERE archived_at IS NULL AND salary IS NOT NULL GROUP BY 1 ORDER BY 3 DESC`);
      return { departments: rows };
    },
  },
  propose_leave: {
    roles: ALL,
    description: 'Prepare a leave request for the signed-in user. It is only sent after the user presses Confirm in the app. Call this only when the dates are known.',
    schema: z.object({ type: leaveType.default('annual'), start_date: isoDate, end_date: isoDate, reason: z.string().max(300).default('') }),
    step: 'Prepared a leave request',
    run: async (user, args) => {
      if (!user.employee_id) throw badRequest('Your account is not linked to an employee record.');
      const check = await leave.preview(pool, user.employee_id, args);
      return { proposal: { kind: 'request_leave', ...args, ...check } };
    },
  },
  propose_decision: {
    roles: ['admin', 'manager'],
    description: 'Prepare to approve or reject one pending leave request by its id. It only happens after the user presses Confirm in the app.',
    schema: z.object({ request_id: id, approve: z.boolean() }),
    step: 'Prepared a decision',
    run: async (user, args) => {
      const r = await leave.get(user, args.request_id);
      if (!r.can_decide) throw badRequest('This request is not waiting for your decision.');
      return { proposal: { kind: 'decide_leave', request_id: r.id, approve: args.approve, employee_name: r.employee_name, type_name: r.type_name, start_date: r.start_date, end_date: r.end_date, days: r.days } };
    },
  },
};

const forRole = (role) => Object.fromEntries(Object.entries(tools).filter(([, tool]) => tool.roles.includes(role)));

function definitions(role) {
  return Object.entries(forRole(role)).map(([name, tool]) => {
    const { $schema: _schema, ...parameters } = z.toJSONSchema(tool.schema, { io: 'input', unrepresentable: 'any' });
    return { type: 'function', function: { name, description: tool.description, parameters } };
  });
}

module.exports = { forRole, definitions };
