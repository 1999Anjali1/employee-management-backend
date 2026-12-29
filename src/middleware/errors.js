const multer = require('multer');
const { AppError } = require('../lib/errors');

function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) return res.status(err.status).json({ error: err.message, fields: err.fields });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: 'The file is too large. The limit is 5 MB.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request is not valid JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  // Details stay in the server log. The user never sees SQL or stack traces.
  console.error(`${req.method} ${req.path}`, err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
}

module.exports = { errorHandler };
