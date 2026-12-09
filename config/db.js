import dotenv from 'dotenv';

export function loadConfig() {
  dotenv.config();

  return {
    port: process.env.PORT ?? 4000,
  };
}
