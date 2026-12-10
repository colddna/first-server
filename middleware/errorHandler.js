// Fixed messages for client mistakes caught before a route runs (by express.json()).
const CLIENT_ERROR_MESSAGES = {
  'entity.parse.failed': 'Invalid JSON',
  'entity.too.large': 'Request body too large',
};

export function errorHandler(err, req, res, next) {
  const status = err.status ?? err.statusCode;

  // A 4xx that Express marks safe to expose is the client's mistake: send its status with a fixed message.
  if (err.expose && status >= 400 && status < 500) {
    return res.status(status).json({ error: CLIENT_ERROR_MESSAGES[err.type] ?? 'Bad request' });
  }

  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
}
