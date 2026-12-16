import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { migrations } from "../db/migrations.mjs";
import { pool } from "../lib/api.ts";
import * as orders from "../app/api/orders/route.ts";

const valid = {
  customer: "测试甲",
  phone: "+61 400 000 000",
  destination: "墨尔本",
  departure: "2027-06-01",
  days: 1,
  travelers: 2,
  budget: 8000,
  needs: "带行李",
  platform_order_no: "  0012  ",
  platform: "  平台甲  ",
};

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  pool.query = (sql, params) =>
    db.query(sql, params, { parsers: { 1082: (v) => v } });
  await db.exec(readFileSync("db/schema.sql", "utf8"));
  for (const sql of migrations) await db.query(sql);
  await db.exec(readFileSync("db/seed.sql", "utf8"));
  return db;
}

function postOrder(data, role = "sales") {
  return orders.POST(
    new Request("http://localhost/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(role === null ? {} : { "x-role": role }),
      },
      body: JSON.stringify(data),
    }),
  );
}

async function getOrders() {
  const res = await orders.GET();
  assert.equal(res.status, 200);
  return (await res.json()).data;
}

test("新增订单保存平台字段，历史记录缺值保持 null", async (t) => {
  await setup(t);
  const initial = await getOrders();
  assert.equal(initial.length, 7);
  assert.ok(
    initial.every((o) => o.platform_order_no === null && o.platform === null),
  );

  const res = await postOrder({
    ...valid,
    id: 999,
    status: "done",
    created_at: "2000-01-01T00:00:00.000Z",
    quoted_at: "2000-01-01T00:00:00.000Z",
  });
  assert.equal(res.status, 201);
  const created = (await res.json()).data;
  assert.equal(created.id, 8);
  assert.equal(created.customer, "测试甲");
  assert.equal(created.phone, "+61 400 000 000");
  assert.equal(created.destination, "墨尔本");
  assert.equal(created.departure, "2027-06-01");
  assert.equal(created.days, 1);
  assert.equal(created.travelers, 2);
  assert.equal(created.budget, 8000);
  assert.equal(created.needs, "带行李");
  assert.equal(created.platform_order_no, "0012");
  assert.equal(created.platform, "平台甲");
  assert.equal(created.status, "pending");
  assert.equal(created.quoted_at, null);
  assert.notEqual(created.created_at, "2000-01-01T00:00:00.000Z");
  assert.ok(Number.isFinite(Date.parse(created.created_at)));

  const after = await getOrders();
  assert.equal(after.length, 8);
  assert.equal(after[0].id, created.id);
  assert.equal(after[0].platform_order_no, "0012");
  assert.equal(after[0].platform, "平台甲");
  assert.ok(
    after.every((o, i) => i === 0 || after[i - 1].id > o.id),
    "GET 应按 id 降序",
  );
  assert.ok(
    after
      .slice(1)
      .every((o) => o.platform_order_no === null && o.platform === null),
    "历史订单平台字段应保持 null",
  );
});

test("平台字段仅去除首尾空白，保留大小写、内部字符和前导零", async (t) => {
  await setup(t);
  const res = await postOrder({
    ...valid,
    platform_order_no: "  Ab-0012  ",
    platform: "  Platform 甲/B  ",
  });
  assert.equal(res.status, 201);
  const created = (await res.json()).data;
  assert.equal(created.platform_order_no, "Ab-0012");
  assert.equal(created.platform, "Platform 甲/B");
});

test("平台字段校验失败、角色错误及缺预算均不写库", async (t) => {
  await setup(t);
  const cases = [
    [
      "同时缺失两个平台字段",
      { platform_order_no: undefined, platform: undefined },
      "请填写平台订单号",
    ],
    ["缺失平台订单号", { platform_order_no: undefined }, "请填写平台订单号"],
    ["平台订单号空串", { platform_order_no: "" }, "请填写平台订单号"],
    ["平台订单号全空格", { platform_order_no: "   " }, "请填写平台订单号"],
    ["平台订单号为数字", { platform_order_no: 12 }, "请填写平台订单号"],
    [
      "平台订单号含 NUL",
      { platform_order_no: "00\0" + "12" },
      "请填写平台订单号",
    ],
    ["仅填平台单号", { platform: undefined }, "请填写平台标识"],
    ["平台标识空串", { platform: "" }, "请填写平台标识"],
    ["平台标识全空格", { platform: "   " }, "请填写平台标识"],
    ["平台标识为数字", { platform: 123 }, "请填写平台标识"],
    ["平台标识含 NUL", { platform: "平台\0甲" }, "请填写平台标识"],
    [
      "补齐平台字段但缺预算",
      { budget: undefined },
      "请输入 1 至 2147483647 的整数",
    ],
  ];
  for (const [label, patch, message] of cases) {
    const res = await postOrder({ ...valid, ...patch });
    assert.equal(res.status, 400, label);
    assert.deepEqual(await res.json(), { error: message }, label);
  }
  for (const role of ["ops", null]) {
    const res = await postOrder(valid, role);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: "当前角色无操作权限" });
    const deniedInvalid = await postOrder(
      { ...valid, platform_order_no: "" },
      role,
    );
    assert.equal(deniedInvalid.status, 403);
    assert.deepEqual(await deniedInvalid.json(), {
      error: "当前角色无操作权限",
    });
  }
  assert.equal((await getOrders()).length, 7);
});

test("增量迁移可重复执行并保留历史订单原值", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(readFileSync("db/schema.sql", "utf8"));
  await db.exec(readFileSync("db/seed.sql", "utf8"));
  const legacy = (await db.query("SELECT * FROM orders ORDER BY id")).rows;
  assert.equal(legacy.length, 7);

  for (let i = 0; i < 2; i++)
    for (const sql of migrations) await db.query(sql);

  const migrated = (await db.query("SELECT * FROM orders ORDER BY id")).rows;
  assert.equal(migrated.length, 7);
  for (let i = 0; i < legacy.length; i++) {
    for (const [key, value] of Object.entries(legacy[i]))
      assert.deepEqual(migrated[i][key], value);
    assert.equal(migrated[i].platform_order_no, null);
    assert.equal(migrated[i].platform, null);
  }
  const columns = await db.query(
    "SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name='orders' AND column_name IN ('platform_order_no','platform') ORDER BY column_name",
  );
  assert.equal(columns.rows.length, 2);
  for (const column of columns.rows) {
    assert.equal(column.is_nullable, "YES");
    assert.equal(column.column_default, null);
  }
  const inserted = (
    await db.query(
      "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget) VALUES('旧列写入','13900000000','南京','2027-06-01',1,2,100) RETURNING platform_order_no,platform",
    )
  ).rows[0];
  assert.deepEqual(inserted, { platform_order_no: null, platform: null });
});
