import { parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { migrations } from "../db/migrations.mjs";
const db = new PGlite();
await db.exec(readFileSync("db/schema.sql", "utf8"));
for (const sql of migrations) await db.query(sql);
await db.exec(readFileSync("db/seed.sql", "utf8"));
parentPort.on("message", async ({ sql, params, id }) => {
  try {
    const { rows } = await db.query(sql, params, {
      parsers: { 1082: (v) => v },
    });
    parentPort.postMessage({ id, rows });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});
