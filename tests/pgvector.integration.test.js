import test from "node:test";
import assert from "node:assert/strict";
import { createDatabasePool } from "../db/pool.js";
import { runMigrations } from "../db/migrate.js";

const testDatabaseUrl = process.env.GS_AI_004_TEST_DATABASE_URL;
const expectedDatabase = "goodsharing_ai_search_test";

function createVector(index) {
  const values = Array(768).fill(0);
  values[index] = 1;
  return `[${values.join(",")}]`;
}

test(
  "PostgreSQL pgvector integration: persistence, similarity, filtering and migrations",
  { skip: !testDatabaseUrl },
  async () => {
    const databaseUrl = new URL(testDatabaseUrl);
    const databaseName = databaseUrl.pathname.replace(/^\/+/, "");

    assert.equal(
      databaseName,
      expectedDatabase,
      "Refusing to run integration tests against a non-test database",
    );

    const pool = createDatabasePool({
      connectionString: testDatabaseUrl,
    });

    let client;

    try {
      const databaseResult = await pool.query(
        "SELECT current_database() AS database",
      );

      assert.equal(databaseResult.rows[0].database, expectedDatabase);

      await runMigrations(pool);
      await runMigrations(pool);

      const migrationResult = await pool.query(
        "SELECT COUNT(*)::int AS count FROM schema_migrations WHERE version = $1",
        ["001_create_post_embeddings"],
      );

      assert.equal(migrationResult.rows[0].count, 1);

      client = await pool.connect();
      await client.query("BEGIN");

      try {
        const records = [
          {
            id: 940001,
            category: "BOOK",
            hash: "integration-book",
            vector: createVector(0),
            active: true,
          },
          {
            id: 940002,
            category: "CLOTH",
            hash: "integration-cloth",
            vector: createVector(1),
            active: true,
          },
          {
            id: 940003,
            category: "BOOK",
            hash: "integration-inactive",
            vector: createVector(0),
            active: false,
          },
        ];

        for (const record of records) {
          await client.query(
            `INSERT INTO post_embeddings
              (post_id, category, content_hash, embedding,
               embedding_model, embedding_version, is_active)
             VALUES ($1, $2, $3, $4::vector, $5, $6, $7)`,
            [
              record.id,
              record.category,
              record.hash,
              record.vector,
              "integration-test",
              "1",
              record.active,
            ],
          );
        }

        const dimensions = await client.query(
          `SELECT post_id, vector_dims(embedding) AS dimensions
           FROM post_embeddings
           WHERE post_id = ANY($1::bigint[])
           ORDER BY post_id`,
          [[940001, 940002, 940003]],
        );

        assert.equal(dimensions.rowCount, 3);
        assert.ok(dimensions.rows.every((row) => row.dimensions === 768));

        const similarity = await client.query(
          `SELECT post_id,
                  1 - (embedding <=> $1::vector) AS similarity
           FROM post_embeddings
           WHERE post_id = ANY($2::bigint[])
             AND is_active = TRUE
           ORDER BY embedding <=> $1::vector`,
          [createVector(0), [940001, 940002, 940003]],
        );

        assert.deepEqual(
          similarity.rows.map((row) => Number(row.post_id)),
          [940001, 940002],
        );
        assert.ok(Math.abs(Number(similarity.rows[0].similarity) - 1) < 0.0001);
        assert.ok(Math.abs(Number(similarity.rows[1].similarity)) < 0.0001);

        const categoryResults = await client.query(
          `SELECT post_id
           FROM post_embeddings
           WHERE category = $1
             AND is_active = TRUE
             AND post_id = ANY($2::bigint[])
           ORDER BY post_id`,
          ["BOOK", [940001, 940002, 940003]],
        );

        assert.deepEqual(
          categoryResults.rows.map((row) => Number(row.post_id)),
          [940001],
        );

        const inactiveResults = await client.query(
          `SELECT post_id
           FROM post_embeddings
           WHERE is_active = TRUE
             AND post_id = $1`,
          [940003],
        );

        assert.equal(inactiveResults.rowCount, 0);
      } finally {
        await client.query("ROLLBACK");
      }
    } finally {
      client?.release();
      await pool.end();
    }
  },
);
