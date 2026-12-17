import { parentPort, workerData } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const files = workerData?.seed === false ? ["schema"] : ["schema", "seed"];
for (const file of files)
  await db.exec(readFileSync("db/" + file + ".sql", "utf8"));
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
