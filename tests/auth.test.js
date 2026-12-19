import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import { startServer } from "../index.js";

test("both AI mutations enforce JWT authentication and input validation", async (t) => {
  const originalJwtSecret = process.env.JWT_SECRET;
  let running;

  t.after(async () => {
    if (running) {
      await running.stop();
    }

    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  });

  const secret = "integration-test-secret";
  process.env.JWT_SECRET = secret;
  running = await startServer({ port: 0 });

  if (!running.httpServer.listening) {
    await once(running.httpServer, "listening");
  }

  const endpoint = `http://127.0.0.1:${running.httpServer.address().port}/graphql`;
  const validToken = jwt.sign(
    { id: "integration-test-user", role: "USER" },
    secret,
  );

  const mutations = [
    {
      name: "improvePostContent",
      buildQuery: (title, description) => `mutation {
        improvePostContent(input: {
          title: ${JSON.stringify(title)}
          description: ${JSON.stringify(description)}
          language: ENGLISH
        }) {
          improvedTitle
        }
      }`,
    },
    {
      name: "suggestPostCategory",
      buildQuery: (title, description) => `mutation {
        suggestPostCategory(input: {
          title: ${JSON.stringify(title)}
          description: ${JSON.stringify(description)}
        }) {
          category
          status
        }
      }`,
    },
  ];

  async function send(query, headers = {}) {
    return fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        connection: "close",
        ...headers,
      },
      body: JSON.stringify({ query }),
    });
  }

  for (const mutation of mutations) {
    await t.test(`${mutation.name} rejects missing authentication`, async () => {
      const response = await send(mutation.buildQuery("Book", "A book to donate"));
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.data, null);
      assert.equal(body.errors?.[0]?.extensions?.code, "UNAUTHENTICATED");
    });

    await t.test(`${mutation.name} rejects an invalid JWT`, async () => {
      const response = await send(
        mutation.buildQuery("Book", "A book to donate"),
        { authorization: "Bearer invalid-token" },
      );
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.data, null);
      assert.equal(body.errors?.[0]?.extensions?.code, "UNAUTHENTICATED");
    });

    await t.test(`${mutation.name} rejects a forged x-user header`, async () => {
      const response = await send(
        mutation.buildQuery("Book", "A book to donate"),
        {
          "x-user": JSON.stringify({ id: "forged-user", role: "USER" }),
        },
      );
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.data, null);
      assert.equal(body.errors?.[0]?.extensions?.code, "UNAUTHENTICATED");
    });

    const invalidInputs = [
      { name: "empty title", title: "   ", description: "A donation" },
      { name: "empty description", title: "Book", description: "   " },
      { name: "oversized title", title: "T".repeat(201), description: "A donation" },
      { name: "oversized description", title: "Book", description: "D".repeat(5001) },
    ];

    for (const input of invalidInputs) {
      await t.test(`${mutation.name} rejects ${input.name}`, async () => {
        const response = await send(
          mutation.buildQuery(input.title, input.description),
          { authorization: `Bearer ${validToken}` },
        );
        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.data, null);
        assert.equal(body.errors?.[0]?.extensions?.code, "BAD_USER_INPUT");
      });
    }
  }
});
