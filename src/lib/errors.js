/** An error that is safe to show to the user. Anything else becomes a generic 500. */
class AppError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const badRequest = (message, fields) => new AppError(400, message, fields);
const forbidden = (message = 'You do not have permission to do this.') => new AppError(403, message);
const notFound = (what) => new AppError(404, `${what} not found.`);
const conflict = (message) => new AppError(409, message);

module.exports = { AppError, badRequest, forbidden, notFound, conflict };
