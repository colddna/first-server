import mongoose from 'mongoose';

// Tests use their own database on the same cluster, never the app's real data.
// The dbName option overrides whatever database is named in MONGODB_URI.
export const TEST_DB_NAME = 'first-server-test';

export async function connectTestDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set; run tests with npm test so .env is loaded');

  await mongoose.connect(uri, { dbName: TEST_DB_NAME });

  // Safety check before anything gets deleted.
  if (mongoose.connection.name !== TEST_DB_NAME) {
    throw new Error(`Refusing to run tests against database "${mongoose.connection.name}"`);
  }
}

// Empty every collection so each test starts from a clean slate.
export async function clearTestDb() {
  if (mongoose.connection.name !== TEST_DB_NAME) {
    throw new Error(`Refusing to clear database "${mongoose.connection.name}"`);
  }
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

export async function disconnectTestDb() {
  await mongoose.disconnect();
}
