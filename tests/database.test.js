import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getMigrationDatabaseUrl, runMigrations } from "../db/migrate.js";

async function createTestEnvironment(t, { shouldFail = false } = {}) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "gs-ai-004-migrations-"),
  );

  await fs.writeFile(
    path.join(directory, "001_test_migration.sql"),
    "CREATE TABLE migration_test_marker (id INTEGER);",
  );

  const state = {
    applied: new Set(),
    executedMigrations: [],
    advisoryLockCalls: 0,
    rollbackCalls: 0,
    commitCalls: 0,
    shouldFail,
  };

  const client = {
    async query(sql, values = []) {
      const statement = sql.trim();

      if (statement === "BEGIN") {
        return { rows: [], rowCount: null };
      }

      if (statement === "COMMIT") {
        state.commitCalls += 1;
        return { rows: [], rowCount: null };
      }

      if (statement === "ROLLBACK") {
        state.rollbackCalls += 1;
        return { rows: [], rowCount: null };
      }

      if (statement.startsWith("SELECT pg_advisory_xact_lock")) {
        state.advisoryLockCalls += 1;
        assert.deepEqual(values, [20261225, 4004]);
        return { rows: [], rowCount: null };
      }

      if (statement.includes("CREATE TABLE IF NOT EXISTS schema_migrations")) {
        return { rows: [], rowCount: null };
      }

      if (statement.startsWith("SELECT 1 FROM schema_migrations")) {
        return {
          rows: state.applied.has(values[0]) ? [{ "?column?": 1 }] : [],
          rowCount: state.applied.has(values[0]) ? 1 : 0,
        };
      }

      if (statement.startsWith("INSERT INTO schema_migrations")) {
        state.applied.add(values[0]);
        return { rows: [], rowCount: 1 };
      }

      if (statement.startsWith("CREATE TABLE migration_test_marker")) {
        state.executedMigrations.push(statement);

        if (state.shouldFail) {
          throw new Error("Simulated migration failure");
        }

        return { rows: [], rowCount: null };
      }

      throw new Error(`Unexpected SQL statement: ${statement}`);
    },

    release() {
      state.released = true;
    },
  };

  const pool = {
    async connect() {
      return client;
    },
  };

  t.after(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  return { directory, pool, state };
}

test("applies a migration and records its version", async (t) => {
  const { directory, pool, state } = await createTestEnvironment(t);

  await runMigrations(pool, { directory });

  assert.equal(state.applied.has("001_test_migration"), true);
  assert.equal(state.executedMigrations.length, 1);
  assert.equal(state.advisoryLockCalls, 2);
  assert.equal(state.rollbackCalls, 0);
  assert.equal(state.released, true);
});

test("skips a migration that has already been applied", async (t) => {
  const { directory, pool, state } = await createTestEnvironment(t);

  await runMigrations(pool, { directory });
  await runMigrations(pool, { directory });

  assert.equal(state.executedMigrations.length, 1);
  assert.equal(state.applied.size, 1);
  assert.equal(state.released, true);
});

test("rolls back a failed migration and releases the connection", async (t) => {
  const { directory, pool, state } = await createTestEnvironment(t, {
    shouldFail: true,
  });

  await assert.rejects(
    runMigrations(pool, { directory }),
    (error) => {
      assert.match(error.message, /Migration 001_test_migration failed/);
      assert.match(error.cause?.message, /Simulated migration failure/);
      return true;
    },
  );

  assert.equal(state.applied.has("001_test_migration"), false);
  assert.equal(state.rollbackCalls, 1);
  assert.equal(state.released, true);
});

test("retries a failed migration successfully on a subsequent run", async (t) => {
  const { directory, pool, state } = await createTestEnvironment(t, {
    shouldFail: true,
  });

  await assert.rejects(runMigrations(pool, { directory }));

  state.shouldFail = false;

  await runMigrations(pool, { directory });

  assert.equal(state.applied.has("001_test_migration"), true);
  assert.equal(state.executedMigrations.length, 2);
  assert.equal(state.rollbackCalls, 1);
  assert.equal(state.released, true);
});

test("acquires an advisory transaction lock before each migration", async (t) => {
  const { directory, pool, state } = await createTestEnvironment(t);

  await runMigrations(pool, { directory });

  assert.equal(state.advisoryLockCalls, 2);
  assert.equal(state.commitCalls, 2);
});


test("requires a dedicated migration database URL", () => {
  assert.throws(
    () => getMigrationDatabaseUrl({ DATABASE_URL: "postgresql://runtime" }),
    /MIGRATION_DATABASE_URL environment variable is required/,
  );
});

test("rejects a blank migration database URL", () => {
  assert.throws(
    () => getMigrationDatabaseUrl({ MIGRATION_DATABASE_URL: "  " }),
    /MIGRATION_DATABASE_URL environment variable is required/,
  );
});

test("returns the dedicated migration database URL", () => {
  assert.equal(
    getMigrationDatabaseUrl({
      DATABASE_URL: "postgresql://runtime",
      MIGRATION_DATABASE_URL: "postgresql://migrator",
    }),
    "postgresql://migrator",
  );
});
