import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabasePool } from "./pool.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const migrationsDirectory = path.join(currentDirectory, "migrations");

// Shared lock key for this service's migration runner.
const ADVISORY_LOCK_KEYS = [20261225, 4004];

export function getMigrationDatabaseUrl(env = process.env) {
  const connectionString = env.MIGRATION_DATABASE_URL;

  if (typeof connectionString !== "string" || !connectionString.trim()) {
    throw new Error("MIGRATION_DATABASE_URL environment variable is required");
  }

  return connectionString;
}

async function rollbackAndThrow(client, error, message) {
  try {
    await client.query("ROLLBACK");
  } catch (rollbackError) {
    throw new AggregateError(
      [error, rollbackError],
      `${message}; rollback also failed`,
      { cause: error },
    );
  }

  throw new Error(message, { cause: error });
}

export async function runMigrations(
  pool,
  { directory = migrationsDirectory } = {},
) {
  const client = await pool.connect();

  try {
    // Initialize migration tracking safely.
    await client.query("BEGIN");

    try {
      await client.query(
        "SELECT pg_advisory_xact_lock($1, $2)",
        ADVISORY_LOCK_KEYS,
      );

      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await client.query("COMMIT");
    } catch (error) {
      await rollbackAndThrow(
        client,
        error,
        "Failed to initialize migration tracking",
      );
    }

    const files = (await fs.readdir(directory))
      .filter((file) => file.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const version = file.replace(/\.sql$/, "");
      const sql = await fs.readFile(path.join(directory, file), "utf8");

      await client.query("BEGIN");

      try {
        // The transaction-level lock is automatically released on COMMIT
        // or ROLLBACK.
        await client.query(
          "SELECT pg_advisory_xact_lock($1, $2)",
          ADVISORY_LOCK_KEYS,
        );

        const result = await client.query(
          "SELECT 1 FROM schema_migrations WHERE version = $1",
          [version],
        );

        if (result.rowCount > 0) {
          await client.query("COMMIT");
          continue;
        }

        await client.query(sql);

        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [version],
        );

        await client.query("COMMIT");
      } catch (error) {
        await rollbackAndThrow(
          client,
          error,
          `Migration ${version} failed`,
        );
      }
    }
  } finally {
    client.release();
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const pool = createDatabasePool({
    connectionString: getMigrationDatabaseUrl(),
  });

  try {
    await runMigrations(pool);
    process.stdout.write("Database migrations completed successfully.\n");
  } catch (error) {
    process.stderr.write(`Database migration failed: ${error.message}\n`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
