import dotenv from 'dotenv';
import mongoose from 'mongoose';

export function loadConfig() {
  dotenv.config();

  return {
    port: process.env.PORT ?? 4000,
    mongoUri: process.env.MONGODB_URI,
  };
}

export async function connectDB(uri) {
  if (!uri) {
    console.error('❌ MongoDB connection failed: MONGODB_URI is not set in .env');
    process.exit(1);
  }

  try {
    const conn = await mongoose.connect(uri);
    console.log(`✅ MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
  } catch (err) {
    console.error(`❌ MongoDB connection failed: ${err.message}`);
    process.exit(1);
  }
}
