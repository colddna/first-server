// Load .env before any other module runs, so values read at import time
// (like CLIENT_URL in app.js) are already set.
import 'dotenv/config';
import { loadConfig, connectDB } from './config/db.js';
import app from './app.js';

const config = loadConfig();
const PORT = config.port;

await connectDB(config.mongoUri);

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
