import pg from "pg";
import { readFileSync, existsSync } from "node:fs";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.DATABASE_URL) throw Error("请在 .env.local 配置 DATABASE_URL");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  for (const file of [
    "schema",
    ...(process.argv.includes("--seed") ? ["seed"] : []),
  ])
    await client.query(
      readFileSync(new URL(file + ".sql", import.meta.url), "utf8"),
    );
  await client.query("COMMIT");
  console.log("数据库初始化完成");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
