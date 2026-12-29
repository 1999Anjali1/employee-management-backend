/** Turns tool results into plain sentences. Used when there is no AI model, and for private figures. */
const { parse } = require('../lib/dates');

const day = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(parse(iso));
const range = (a, b) => (a === b ? day(a) : `${day(a)} to ${day(b)}`);
const money = (n) => `QAR ${Number(n).toLocaleString('en-US')}`;
const plural = (n, word) => `${n} ${n === 1 ? word : /person$/.test(word) ? 'people' : `${word}s`}`;
const bullets = (lines) => lines.map((l) => `- ${l}`).join('\n');

const answers = {
  find_people: ({ total, people }) =>
    total ? `I found ${plural(total, 'person')}:\n${bullets(people.map((p) => `${p.name}, ${p.position} (${p.department})`))}` : 'I found nobody who matches that.',
  count_people: ({ total, departments }) => `There are ${plural(total, 'employee')}:\n${bullets(departments.map((d) => `${d.department ?? 'No department'}: ${d.people}`))}`,
  who_is_away: ({ from, to, away }) =>
    away.length ? `Away ${range(from, to)}:\n${bullets(away.map((a) => `${a.name} (${a.department}), ${range(a.from, a.to)}`))}` : `Nobody has approved leave ${from === to ? 'on' : 'from'} ${range(from, to)}.`,
  my_leave_balance: ({ balances }) =>
    balances.length ? `Your leave this year:\n${bullets(balances.map((b) => (b.remaining === null ? `${b.name}: ${plural(b.used, 'day')} used` : `${b.name}: ${b.remaining} of ${b.entitled} days left`)))}` : 'Your account is not linked to an employee record, so there is no leave balance.',
  pending_requests: ({ total, requests }) =>
    total ? `${plural(total, 'request')} waiting for you:\n${bullets(requests.map((r) => `${r.name}: ${r.type}, ${range(r.from, r.to)} (${plural(r.days, 'day')})`))}` : 'No leave requests are waiting for you.',
  expiring_documents: ({ within_days, total, documents }) =>
    total ? `${plural(total, 'document')} expired or expiring within ${within_days} days:\n${bullets(documents.map((d) => `${d.name}: ${d.document}, ${d.days_left < 0 ? `expired ${day(d.expires)}` : `expires ${day(d.expires)} (${plural(d.days_left, 'day')})`}`))}` : `No documents expire within ${within_days} days.`,
  salary_summary: ({ departments }) => `Average salary by department:\n${bullets(departments.map((d) => `${d.department ?? 'No department'}: ${money(d.average)}${d.people > 1 ? ` (${money(d.min)} to ${money(d.max)})` : ''}`))}`,
  propose_leave: ({ proposal: p }) => `I prepared ${plural(p.days, 'day')} of ${p.type_name.toLowerCase()}, ${range(p.start_date, p.end_date)}. Please check it and confirm.`,
  propose_decision: ({ proposal: p }) => `I prepared to ${p.approve ? 'approve' : 'reject'} ${p.employee_name}'s ${p.type_name.toLowerCase()}, ${range(p.start_date, p.end_date)}. Please check it and confirm.`,
};

module.exports = { answers };
