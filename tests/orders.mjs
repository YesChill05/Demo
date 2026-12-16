import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { migrations } from "../db/migrations.mjs";
import { pool } from "../lib/api.ts";
import { privateOrderNo } from "../lib/private-order-no.ts";
import * as orders from "../app/api/orders/route.ts";

const base = {
  customer: "测试甲",
  phone: "+61 400 000 000",
  destination: "墨尔本",
  departure: "2027-06-01",
  days: 1,
  travelers: 2,
  budget: 8000,
  needs: "带行李",
};
const external = (platform, platform_order_no = "  0012  ") => ({
  ...base,
  platform,
  platform_order_no,
});
const privateInput = { ...base, platform: "私域" };
const privatePattern =
  /^SY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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

function trackOrderInserts() {
  let calls = 0;
  const query = pool.query;
  pool.query = (sql, params) => {
    if (typeof sql === "string" && /^\s*INSERT\s+INTO\s+orders\b/i.test(sql))
      calls += 1;
    return query(sql, params);
  };
  return {
    get calls() {
      return calls;
    },
    restore() {
      pool.query = query;
    },
  };
}

test("飞猪新增保存平台字段并忽略伪造系统字段", async (t) => {
  await setup(t);
  const initial = await getOrders();
  assert.equal(initial.length, 7);
  assert.ok(
    initial.every((o) => o.platform_order_no === null && o.platform === null),
  );

  const res = await postOrder({
    ...external("飞猪"),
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
  assert.equal(created.platform, "飞猪");
  assert.equal(created.platform_order_no, "0012");
  assert.equal(created.status, "pending");
  assert.equal(created.quoted_at, null);
  assert.notEqual(created.created_at, "2000-01-01T00:00:00.000Z");
  assert.ok(Number.isFinite(Date.parse(created.created_at)));

  const after = await getOrders();
  assert.equal(after.length, 8);
  assert.equal(after[0].id, created.id);
  assert.equal(after[0].platform, "飞猪");
  assert.equal(after[0].platform_order_no, "0012");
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

test("携程新增同样接受带首尾空格的 0012 并保留前导零", async (t) => {
  await setup(t);
  const res = await postOrder(external("携程"));
  assert.equal(res.status, 201);
  const created = (await res.json()).data;
  assert.equal(created.platform, "携程");
  assert.equal(created.platform_order_no, "0012");
  assert.equal((await getOrders()).length, 8);
});

test("外部平台单号仅 trim 首尾并保留大小写、内部空白和前导零", async (t) => {
  await setup(t);
  const res = await postOrder(external("飞猪", "  Ab 0012  "));
  assert.equal(res.status, 201);
  const created = (await res.json()).data;
  assert.equal(created.platform_order_no, "Ab 0012");
});

test("平台优先校验且非法或缺失平台均不写库", async (t) => {
  await setup(t);
  const cases = [
    ["两字段均缺失", { platform: undefined, platform_order_no: undefined }],
    ["缺平台但填单号", { platform: undefined, platform_order_no: "0012" }],
    ["旧自由文本平台", { platform: "平台甲" }],
    ["平台带首尾空格", { platform: " 飞猪 " }],
    ["平台空串", { platform: "" }],
    ["平台为 null", { platform: null }],
    ["平台为数字", { platform: 123 }],
    ["缺平台且缺预算", { platform: undefined, budget: undefined }],
    ["缺平台且空单号", { platform: undefined, platform_order_no: "" }],
  ];
  for (const [label, patch] of cases) {
    const res = await postOrder({ ...base, ...patch });
    assert.equal(res.status, 400, label);
    assert.deepEqual(await res.json(), { error: "请选择平台" }, label);
  }
  assert.equal((await getOrders()).length, 7);
});

test("飞猪、携程外部单号无效分支全部返回 400 且零写入", async (t) => {
  await setup(t);
  const badOrderNos = [
    ["缺失", undefined],
    ["空串", ""],
    ["纯空白", "   "],
    ["数字", 12],
    ["null", null],
    ["布尔", true],
    ["数组", ["0012"]],
    ["含 NUL", "00\0" + "12"],
  ];
  for (const platform of ["飞猪", "携程"]) {
    for (const [label, value] of badOrderNos) {
      const data = { ...base, platform };
      if (value !== undefined) data.platform_order_no = value;
      const res = await postOrder(data);
      assert.equal(res.status, 400, platform + " " + label);
      assert.deepEqual(
        await res.json(),
        { error: "请填写平台订单号" },
        platform + " " + label,
      );
    }
  }
  for (const role of ["ops", null]) {
    for (const data of [
      external("飞猪"),
      external("携程"),
      { ...privateInput, platform_order_no: "0012" },
      { ...base, platform: "平台甲" },
    ]) {
      const res = await postOrder(data, role);
      assert.equal(res.status, 403);
      assert.deepEqual(await res.json(), {
        error: "当前角色无操作权限",
      });
    }
  }
  assert.equal((await getOrders()).length, 7);
});

test("私域无须提供单号，生成 39 位 SY- 加小写 UUIDv4", async (t) => {
  await setup(t);
  const res = await postOrder({
    ...privateInput,
    id: 999,
    status: "done",
    created_at: "2000-01-01T00:00:00.000Z",
    quoted_at: "2000-01-01T00:00:00.000Z",
  });
  assert.equal(res.status, 201);
  const created = (await res.json()).data;
  assert.equal(created.id, 8);
  assert.equal(created.status, "pending");
  assert.equal(created.platform, "私域");
  assert.equal(created.quoted_at, null);
  assert.notEqual(created.created_at, "2000-01-01T00:00:00.000Z");
  assert.equal(created.platform_order_no.length, 39);
  assert.match(created.platform_order_no, privatePattern);
  assert.equal(created.platform_order_no.slice(0, 3), "SY-");
  const after = await getOrders();
  assert.equal(after.length, 8);
  assert.equal(after[0].platform, "私域");
  assert.equal(after[0].platform_order_no, created.platform_order_no);
});

test("私域显式传单号及校验失败时均不生成、不写库", async (t) => {
  await setup(t);
  const tracker = trackOrderInserts();
  const originalGenerate = privateOrderNo.generate;
  let generateCalls = 0;
  privateOrderNo.generate = () => {
    generateCalls += 1;
    return originalGenerate();
  };
  try {
    const explicitValues = [
      null,
      "",
      "0012",
      0,
      false,
      "SY-12345678-1234-4123-8123-123456789abc",
    ];
    for (const value of explicitValues) {
      const res = await postOrder({
        ...privateInput,
        platform_order_no: value,
      });
      assert.equal(res.status, 400, String(value));
      assert.deepEqual(
        await res.json(),
        { error: "私域平台订单号由系统生成" },
        String(value),
      );
    }
    const missingBudget = await postOrder({
      ...privateInput,
      budget: undefined,
    });
    assert.equal(missingBudget.status, 400);
    assert.deepEqual(await missingBudget.json(), {
      error: "请输入 1 至 2147483647 的整数",
    });
    assert.equal(generateCalls, 0);
    assert.equal(tracker.calls, 0);
    assert.equal((await getOrders()).length, 7);
  } finally {
    privateOrderNo.generate = originalGenerate;
    tracker.restore();
  }
});

test("私域生成抛错或格式无效返回 500 且未调用 INSERT", async (t) => {
  await setup(t);
  const tracker = trackOrderInserts();
  const originalGenerate = privateOrderNo.generate;
  try {
    privateOrderNo.generate = () => {
      throw new Error("模拟生成失败");
    };
    let res = await postOrder(privateInput);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), {
      error: "私域平台订单号生成失败",
    });
    assert.equal(tracker.calls, 0);
    assert.equal((await getOrders()).length, 7);

    const invalidValues = [
      "SY-INVALID",
      "sy-12345678-1234-4123-8123-123456789abc",
      "SY-12345678-1234-4123-8123-123456789ABC",
      "SY-12345678-1234-1123-8123-123456789abc",
      "SY-12345678-1234-4123-0123-123456789abc",
      null,
      123,
    ];
    for (const value of invalidValues) {
      privateOrderNo.generate = () => value;
      res = await postOrder(privateInput);
      assert.equal(res.status, 500, String(value));
      assert.deepEqual(
        await res.json(),
        { error: "私域平台订单号生成失败" },
        String(value),
      );
    }
    assert.equal(tracker.calls, 0);
    assert.equal((await getOrders()).length, 7);
  } finally {
    privateOrderNo.generate = originalGenerate;
    tracker.restore();
  }
});

test("私域强制同号时一个 201、一个 500 且仅新增一行", async (t) => {
  await setup(t);
  const originalGenerate = privateOrderNo.generate;
  const fixed = "SY-12345678-1234-4123-8123-123456789abc";
  privateOrderNo.generate = () => fixed;
  try {
    const first = await postOrder(privateInput);
    assert.equal(first.status, 201);
    const firstData = (await first.json()).data;
    assert.equal(firstData.platform_order_no, fixed);

    const second = await postOrder(privateInput);
    assert.equal(second.status, 500);
    assert.deepEqual(await second.json(), {
      error: "私域平台订单号生成失败",
    });

    const after = await getOrders();
    assert.equal(after.length, 8);
    assert.equal(after.filter((o) => o.platform_order_no === fixed).length, 1);
  } finally {
    privateOrderNo.generate = originalGenerate;
  }
});

test("16 路并发私域创建均为唯一号且新增数与成功数一致", async (t) => {
  await setup(t);
  const responses = await Promise.all(
    Array.from({ length: 16 }, () => postOrder(privateInput)),
  );
  assert.deepEqual(
    responses.map((res) => res.status),
    Array(16).fill(201),
  );
  const bodies = await Promise.all(responses.map((res) => res.json()));
  const numbers = bodies.map((body) => body.data.platform_order_no);
  for (const value of numbers) {
    assert.equal(value.length, 39);
    assert.match(value, privatePattern);
  }
  assert.equal(new Set(numbers).size, 16);
  const after = await getOrders();
  assert.equal(after.length, 23);
  const added = after.filter((o) => o.platform === "私域");
  assert.equal(added.length, 16);
  assert.equal(new Set(added.map((o) => o.platform_order_no)).size, 16);
});

test("增量迁移可重复执行、保留历史并建立私域唯一索引", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(readFileSync("db/schema.sql", "utf8"));
  await db.exec(readFileSync("db/seed.sql", "utf8"));
  const legacy = (await db.query("SELECT * FROM orders ORDER BY id")).rows;
  assert.equal(legacy.length, 7);

  for (let i = 0; i < 2; i++) for (const sql of migrations) await db.query(sql);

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
  const index = await db.query(
    "SELECT indexdef FROM pg_indexes WHERE tablename='orders' AND indexname='orders_private_no_uq'",
  );
  assert.equal(index.rows.length, 1);
  assert.match(index.rows[0].indexdef, /UNIQUE INDEX orders_private_no_uq/);
  assert.match(index.rows[0].indexdef, /WHERE \(platform = '私域'::text\)/);

  const insertOrder = (externalNo, platform = "私域") =>
    db.query(
      "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,platform,platform_order_no) VALUES('历史','13900000000','南京','2027-06-01',1,2,100,$1,$2) RETURNING id",
      [platform, externalNo],
    );
  await insertOrder(null);
  await insertOrder(null);
  const fixed = "SY-12345678-1234-4123-8123-123456789abc";
  await insertOrder(fixed);
  await assert.rejects(insertOrder(fixed), (error) => {
    assert.equal(error.code, "23505");
    assert.equal(error.constraint, "orders_private_no_uq");
    return true;
  });
});

test("历史私域非空同号阻止迁移建索引且整笔回滚", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(readFileSync("db/schema.sql", "utf8"));
  await db.query(migrations[0]);
  await db.query(migrations[1]);
  await db.query(
    "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,platform,platform_order_no) VALUES ('旧单1','13900000000','南京','2027-06-01',1,2,100,'私域','SY-DUP'),('旧单2','13900000001','南京','2027-06-01',1,2,100,'私域','SY-DUP')",
  );
  await db.exec("BEGIN");
  let failed = false;
  try {
    for (const sql of migrations) await db.query(sql);
  } catch (error) {
    failed = true;
    assert.match(String(error.message), /历史私域订单存在重复平台订单号/);
  } finally {
    await db.exec("ROLLBACK");
  }
  assert.equal(failed, true);
  const index = await db.query(
    "SELECT 1 FROM pg_indexes WHERE tablename='orders' AND indexname='orders_private_no_uq'",
  );
  assert.equal(index.rows.length, 0);
  const rows = await db.query("SELECT count(*)::int AS n FROM orders");
  assert.equal(rows.rows[0].n, 2);
});
