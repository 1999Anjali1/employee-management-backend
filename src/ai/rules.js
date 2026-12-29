/** Simple question matching, so the assistant still helps without an AI key or when the provider is down. */
const { addDays, today, parse } = require('../lib/dates');

function findDates(text) {
  const now = today();
  const exact = text.match(/\d{4}-\d{2}-\d{2}/g);
  if (exact) return { from: exact[0], to: exact[1] ?? exact[0] };
  const sunday = addDays(now, -parse(now).getUTCDay()); // The working week in Qatar starts on Sunday.
  if (/next week/.test(text)) return { from: addDays(sunday, 7), to: addDays(sunday, 11) };
  if (/this week/.test(text)) return { from: sunday, to: addDays(sunday, 4) };
  if (/tomorrow/.test(text)) return { from: addDays(now, 1), to: addDays(now, 1) };
  if (/today|now/.test(text)) return { from: now, to: now };
  if (/this month|next 30/.test(text)) return { from: now, to: addDays(now, 30) };
  return null;
}

/** Returns { tool, args } or { reply }. */
function match(question, { departments, role }) {
  const text = question.toLowerCase();
  const department = departments.find((d) => new RegExp(`\\b${d.toLowerCase().replace(/[^a-z0-9 ]/g, '.')}\\b`).test(text));
  const dates = findDates(text);

  if (/salar|\bpay\b|\bpaid\b|earn/.test(text)) {
    return role === 'admin' ? { tool: 'salary_summary', args: {} } : { reply: 'Salaries are private. You can see your own on your profile page.' };
  }
  if (/balance|days (do i have )?left|remaining|how many (leave|annual|sick)/.test(text)) return { tool: 'my_leave_balance', args: {} };
  if (/expir|\bqid\b|passport|visa/.test(text)) {
    const within = Number(text.match(/(\d+) days/)?.[1]);
    return { tool: 'expiring_documents', args: { within_days: within >= 1 && within <= 365 ? within : 60 } };
  }
  if (/(who|anyone|anybody|which).*(away|leave|\boff\b|holiday)/.test(text)) return { tool: 'who_is_away', args: { ...(dates ?? { from: today(), to: addDays(today(), 7) }), ...(department && { department }) } };
  if (/pending|waiting|approv/.test(text)) return role === 'employee' ? { reply: 'Only managers and HR decide leave requests. You can follow yours on the Leave page.' } : { tool: 'pending_requests', args: {} };
  if (/(request|book|apply|take|need|want).*(leave|day off|days off|vacation|holiday)/.test(text)) {
    if (!dates) return { reply: 'Which dates? For example: "Book annual leave 2027-02-07 to 2027-02-09".' };
    const type = ['sick', 'emergency', 'unpaid'].find((t) => text.includes(t)) ?? 'annual';
    return { tool: 'propose_leave', args: { type, start_date: dates.from, end_date: dates.to } };
  }
  if (/how many|headcount|number of/.test(text) && !department) return { tool: 'count_people', args: {} };
  if (department) return { tool: 'find_people', args: { department } };
  const name = question.match(/(?:who is|who's|find|search for|look up)\s+(.{2,60}?)\??$/i)?.[1];
  if (name) return { tool: 'find_people', args: { q: name } };
  return { reply: 'I can help with leave, document expiry dates and finding colleagues. Try "Who is away next week?" or "How many annual leave days do I have left?"' };
}

module.exports = { match };
