import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("production build emits the Worker bundle", async () => {
  const bundle = await readFile(new URL("../dist/server/index.js", import.meta.url));
  assert.ok(bundle.length > 0);
});

test("schema-only migrations create an empty inventory", async () => {
  const directory = new URL("../drizzle/", import.meta.url);
  const migrations = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  assert.ok(migrations.length > 0);
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of migrations) {
      db.exec(await readFile(new URL(file, directory), "utf8"));
    }
    for (const table of ["items", "locations", "performance_events"]) {
      assert.equal(db.prepare(`SELECT count(*) AS count FROM "${table}"`).get().count, 0);
    }
  } finally {
    db.close();
  }
});
