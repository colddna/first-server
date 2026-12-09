import express from 'express';
import morgan from 'morgan';
import { loadConfig, connectDB } from './config/db.js';
import { requestTimer } from './middleware/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import itemsRouter from './routes/items.js';

const config = loadConfig();
const app = express();
const PORT = config.port;

app.use(morgan('dev'));
app.use(express.json());
app.use(requestTimer);


app.get('/api/hello', (req, res) => {
  res.json({ message: 'hello' });
});

app.get('/api/time', (req, res) => {
  res.json({ now: new Date().toISOString() });
});

app.use('/items', itemsRouter);

app.use(errorHandler);

await connectDB(config.mongoUri);

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
