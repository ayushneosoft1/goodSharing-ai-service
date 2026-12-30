import pg from "pg";

const { Pool } = pg;

export function createDatabasePool({
  connectionString = process.env.DATABASE_URL,
  ...options
} = {}) {
  if (!connectionString || !connectionString.trim()) {
    throw new Error("DATABASE_URL environment variable is required");
  }

  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ...options,
  });
}
