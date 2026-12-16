import { build } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, writeFileSync } from "node:fs";
const db = new PGlite();
for (const file of ["schema", "seed"])
  await db.exec(readFileSync("db/" + file + ".sql", "utf8"));
const data = {};
for (const table of ["orders", "suppliers"])
  data[table] = (
    await db.query("SELECT * FROM " + table + " ORDER BY id DESC", [], {
      parsers: { 1082: (v) => v },
    })
  ).rows;
await db.close();
const bundle = await build({
  entryPoints: ["scripts/offline.tsx"],
  bundle: true,
  write: false,
  minify: true,
  jsx: "automatic",
  define: {
    initial: JSON.stringify(data),
    "process.env.NODE_ENV": '"production"',
  },
});
writeFileSync(
  "行舟离线版.html",
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>行舟 · 离线体验</title><style>${readFileSync("app/globals.css", "utf8")}aside{text-align:center;background:#e0f6ef;color:#007e71;padding:5px}</style><aside>离线体验 · 数据仅保存在当前浏览器，与服务器版互不相通</aside><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script></html>`,
);
