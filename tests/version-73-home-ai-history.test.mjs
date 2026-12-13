import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("historical message storage and user-scoped deletion survive AI retirement", async () => {
  const schema = await read("db/schema.ts");
  const migration = await read("drizzle/0010_chemical_tigra.sql");
  const deletion = await read("app/api/account/deletion-request/route.ts");
  const auth = await read("app/lib/site-user-auth.ts");

  assert.match(schema, /customerAiMessages = sqliteTable\(\s*"customer_ai_messages"/s);
  assert.match(migration, /CREATE TABLE `customer_ai_messages`/);
  assert.match(migration, /`user_id` text NOT NULL/);
  assert.match(deletion, /const user = await getSiteUserSession\(\)/);
  assert.match(deletion, /DELETE FROM customer_ai_messages WHERE user_id=\?"\)\.bind\(user\.id\)/);
  assert.match(deletion, /hasTrustedOrigin\(request\)/);
  assert.match(auth, /PRIVACY_VERSION = "2026-09-v2"/);
});
