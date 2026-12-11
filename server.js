import { loadConfig, connectDB } from './config/db.js';
import app from './app.js';

const config = loadConfig();
const PORT = config.port;

await connectDB(config.mongoUri);

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
