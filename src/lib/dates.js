/** Date helpers that work on 'YYYY-MM-DD' strings in UTC, so no time zone can shift a day. */
const DAY = 86400000;
const parse = (iso) => new Date(`${iso}T00:00:00Z`);
const format = (date) => date.toISOString().slice(0, 10);
const addDays = (iso, days) => format(new Date(parse(iso).getTime() + days * DAY));

/** Today in Qatar, whatever time zone the server runs in. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar' }).format(new Date());

const isWeekend = (iso) => [5, 6].includes(parse(iso).getUTCDay()); // Friday and Saturday

function workingDays(start, end) {
  let count = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) if (!isWeekend(day)) count += 1;
  return count;
}

const daysBetween = (from, to) => Math.round((parse(to) - parse(from)) / DAY);

module.exports = { addDays, today, isWeekend, workingDays, daysBetween, parse, format };
