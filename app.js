import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import { requestTimer } from './middleware/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import itemsRouter from './routes/items.js';
import authRouter from './routes/auth.js';
import weatherRouter from './routes/weather.js';
import { uploadDir } from './lib/storage.js';

// Builds the Express app without connecting to MongoDB or listening on a port,
// so tests can import it and send requests straight to it with Supertest.
const app = express();

// Request logging is noise in test output; Jest sets NODE_ENV to 'test'.
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// Only the frontend's origin may call this API from a browser; no wildcard.
// CORS runs before body parsing and the routes so preflight (OPTIONS) requests
// are answered here and every response, errors included, carries the CORS headers.
const CLIENT_URL = process.env.CLIENT_URL ?? 'http://localhost:8081';
app.use(cors({ origin: CLIENT_URL }));

app.use(express.json());
if (process.env.NODE_ENV !== 'test') {
  app.use(requestTimer);
}

app.get('/api/hello', async (req, res) => {
  res.json({ message: 'hello' });
});

app.get('/api/time', async (req, res) => {
  res.json({ now: new Date().toISOString() });
});

// Serves uploaded images at /uploads/<filename>, the URLs storeFile() hands back.
// nosniff makes browsers trust the Content-Type (set from our own file extension) instead of guessing.
app.use('/uploads', express.static(uploadDir(), {
  setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff'),
}));

app.use('/api/weather', weatherRouter);
app.use('/', authRouter);
app.use('/tasks', itemsRouter);

// Any request that didn't match a route above gets a JSON 404 instead of Express's HTML page.
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(errorHandler);

export default app;
