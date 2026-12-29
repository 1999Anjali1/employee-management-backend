const { z } = require('zod');
const { badRequest } = require('./errors');
const { parse, format } = require('./dates');

/** Returns the parsed value, or throws a 400 that names each wrong field. */
function check(schema, value) {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  throw badRequest(Object.values(fields)[0], fields);
}

const isRealDate = (value) => !Number.isNaN(parse(value).getTime()) && format(parse(value)) === value;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-31.')
  .refine(isRealDate, 'This date does not exist.');
const id = z.coerce.number().int().positive().max(2147483647);
const text = (label, max = 120) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max, `${label} is too long.`);
const email = z.string({ error: 'Email is required.' }).trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
const password = z.string({ error: 'Password is required.' }).min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.');

module.exports = { z, check, isoDate, id, text, email, password };
