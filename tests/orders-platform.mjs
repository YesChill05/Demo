import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pool, privateNoGenerator, orderClock } from "../lib/api.ts";
import * as orders from "../app/api/orders/route.ts";
import * as suppliers from "../app/api/suppliers/route.ts";

const schema = readFileSync("db/schema.sql", "utf8");
const seed = readFileSync("db/seed.sql", "utf8");
const legacySchema = `
CREATE TABLE orders (
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer varchar(50) NOT NULL,
 phone varchar(25) NOT NULL,
 destination varchar(80) NOT NULL,
 departure date NOT NULL,
 days integer NOT NULL CHECK(days BETWEEN 1 AND 365),
 travelers integer NOT NULL CHECK(travelers BETWEEN 1 AND 10000),
 budget integer NOT NULL CHECK(budget>0),
 needs varchar(500) NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','quoted','done')),
 quotes jsonb,
 selected integer,
 remark varchar(500),
 feedback varchar(500),
 created_at timestamptz NOT NULL DEFAULT now(),
 quoted_at timestamptz,
 completed_at timestamptz,
 CHECK ((status='pending')=(selected IS NULL)),
 CHECK ((status='done')=(feedback IS NOT NULL))
);`;
const baseOrder = {
  platform: "飞猪",
  platform_order_no: "0012",
  customer: "测试甲",
  phone: "+61 400 000 000",
  destination: "墨尔本",
  departure: "2027-06-01",
  days: 1,
  travelers: 2,
  budget: 8000,
  needs: "备注带行李",
};
const privateNoRe =
  /^SY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function connectDb(t, { withSeed = false } = {}) {
  const originalNow = orderClock.now;
  orderClock.now = () => new Date("2026-12-17T12:00:00Z");
  t.after(() => {
    orderClock.now = originalNow;
  });
  const db = new PGlite();
  t.after(() => db.close());
  pool.query = (sql, params) =>
    db.query(sql, params, { parsers: { 1082: (value) => value } });
  await db.exec(schema);
  if (withSeed) await db.exec(seed);
  return db;
}
const orderRequest = (data, role = "sales") =>
  new Request("http://localhost/api/orders", {
    method: "POST",
    body: JSON.stringify(data),
    headers: { "content-type": "application/json", "x-role": role },
  });
const postOrder = (data, role) => orders.POST(orderRequest(data, role));
const countOrders = async (db) =>
  Number((await db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n);
const privateInput = (() => {
  const input = { ...baseOrder, platform: "私域" };
  delete input.platform_order_no;
  return input;
})();

test("迁移：新建、旧库升级、重复执行、约束与历史空值", async (t) => {
  const fresh = new PGlite();
  t.after(() => fresh.close());
  await fresh.exec(schema);
  await fresh.exec(schema);
  const columns = await fresh.query(
    "SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name='orders' AND column_name IN ('platform','platform_order_no') ORDER BY column_name",
  );
  assert.deepEqual(columns.rows, [
    {
      column_name: "platform",
      data_type: "text",
      is_nullable: "YES",
      column_default: null,
    },
    {
      column_name: "platform_order_no",
      data_type: "text",
      is_nullable: "YES",
      column_default: null,
    },
  ]);
  const indexes = await fresh.query(
    "SELECT indexname FROM pg_indexes WHERE tablename='orders' AND indexname='orders_private_no_uidx'",
  );
  assert.equal(indexes.rows.length, 1);

  const old = new PGlite();
  t.after(() => old.close());
  await old.exec(legacySchema);
  await old.query(
    "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget) VALUES('历史','13900000001','杭州','2027-06-01',3,2,8000)",
  );
  await old.exec(schema);
  await old.exec(schema);
  const legacy = await old.query(
    "SELECT platform, platform_order_no FROM orders WHERE customer='历史'",
  );
  assert.deepEqual(legacy.rows, [{ platform: null, platform_order_no: null }]);
  const insert = (platform, platformOrderNo) =>
    old.query(
      "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,platform,platform_order_no) VALUES('约束','13900000001','杭州','2027-06-01',3,2,8000,$1,$2)",
      [platform, platformOrderNo],
    );
  await assert.rejects(insert("飞猪", null), /orders_platform_pair_chk/);
  await assert.rejects(insert(null, "0012"), /orders_platform_pair_chk/);
  await assert.rejects(insert("其他", "0012"), /orders_platform_valid_chk/);
  await assert.rejects(
    insert("飞猪", "   "),
    /orders_platform_no_nonempty_chk/,
  );
  await assert.rejects(
    insert("私域", "SY-not-uuid"),
    /orders_private_no_format_chk/,
  );
  const privateNo = "SY-12345678-1234-4123-8123-123456789abc";
  await insert("私域", privateNo);
  await assert.rejects(insert("私域", privateNo), /orders_private_no_uidx/);
  await insert("飞猪", "0012");
  await insert("飞猪", "0012");
  const historical = await old.query(
    "SELECT platform, platform_order_no FROM orders WHERE customer='历史'",
  );
  assert.deepEqual(historical.rows, [
    { platform: null, platform_order_no: null },
  ]);
});

test("接口：校验顺序、两平台 0012、私域生成与 GET 读数", async (t) => {
  const db = await connectDb(t);
  assert.equal(await countOrders(db), 0);
  let res = await postOrder(baseOrder, "ops");
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "当前角色无操作权限" });
  assert.equal(await countOrders(db), 0);

  const noPlatform = { ...baseOrder, departure: "bad" };
  delete noPlatform.platform;
  for (const data of [
    noPlatform,
    { ...baseOrder, platform: null, departure: "bad" },
    { ...baseOrder, platform: "飞猪 ", departure: "bad" },
    { ...baseOrder, platform: "美团", departure: "bad" },
  ]) {
    res = await postOrder(data);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "请选择平台" });
  }
  assert.equal(await countOrders(db), 0);

  const noPlatformNo = { ...baseOrder, departure: "bad" };
  delete noPlatformNo.platform_order_no;
  for (const platform of ["飞猪", "携程"]) {
    for (const platformOrderNo of [
      undefined,
      null,
      123,
      "",
      "   ",
      "\u00a0\t ",
      "001\0 2",
    ]) {
      const input = { ...baseOrder, platform, departure: "bad" };
      if (platformOrderNo === undefined) delete input.platform_order_no;
      else input.platform_order_no = platformOrderNo;
      res = await postOrder(input);
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "请填写平台订单号" });
    }
  }
  res = await postOrder(noPlatformNo);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "请填写平台订单号" });

  res = await postOrder({ ...baseOrder, departure: "bad" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    field: "departure",
    error: "出发日期无效",
  });
  assert.equal(await countOrders(db), 0);

  res = await postOrder(baseOrder);
  assert.equal(res.status, 201);
  const feizhu = (await res.json()).data;
  assert.equal(feizhu.platform, "飞猪");
  assert.equal(feizhu.platform_order_no, "0012");
  assert.equal(feizhu.status, "pending");
  assert.ok(Number.isInteger(feizhu.id));
  assert.ok(feizhu.created_at);
  assert.equal(await countOrders(db), 1);

  res = await postOrder({ ...baseOrder, platform: "携程" });
  assert.equal(res.status, 201);
  const ctrip = (await res.json()).data;
  assert.equal(ctrip.platform, "携程");
  assert.equal(ctrip.platform_order_no, "0012");
  assert.equal(await countOrders(db), 2);

  res = await postOrder({ ...baseOrder, platform_order_no: "  00aB-12  " });
  assert.equal(res.status, 201);
  const trimmed = (await res.json()).data;
  assert.equal(trimmed.platform_order_no, "00aB-12");
  assert.equal(await countOrders(db), 3);

  for (const platformOrderNo of [null, "", "SY-manual"]) {
    res = await postOrder({
      ...baseOrder,
      platform: "私域",
      platform_order_no: platformOrderNo,
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      error: "私域平台订单号由系统生成",
    });
  }
  res = await postOrder({ ...baseOrder, platform: "私域" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    error: "私域平台订单号由系统生成",
  });
  res = await postOrder({ ...baseOrder, platform: "私域", departure: "bad" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    error: "私域平台订单号由系统生成",
  });
  assert.equal(await countOrders(db), 3);

  res = await postOrder(privateInput);
  assert.equal(res.status, 201);
  const privateOrder = (await res.json()).data;
  assert.equal(privateOrder.platform, "私域");
  assert.match(privateOrder.platform_order_no, privateNoRe);
  assert.equal(await countOrders(db), 4);
  res = await postOrder(privateInput);
  assert.equal(res.status, 201);
  const secondPrivate = (await res.json()).data;
  assert.match(secondPrivate.platform_order_no, privateNoRe);
  assert.notEqual(
    secondPrivate.platform_order_no,
    privateOrder.platform_order_no,
  );
  assert.equal(await countOrders(db), 5);

  const listRes = await orders.GET();
  assert.equal(listRes.status, 200);
  const list = (await listRes.json()).data;
  assert.equal(list.length, 5);
  assert.equal(list[0].id, secondPrivate.id);
  assert.equal(list[0].platform_order_no, secondPrivate.platform_order_no);
  assert.equal(list[1].id, privateOrder.id);
  assert.deepEqual(
    list
      .slice(2)
      .map((order) => [order.id, order.platform, order.platform_order_no]),
    [
      [trimmed.id, "飞猪", "00aB-12"],
      [ctrip.id, "携程", "0012"],
      [feizhu.id, "飞猪", "0012"],
    ],
  );
});

test("接口：生成失败、格式不合、并发同号与供应商 409 保持", async (t) => {
  const db = await connectDb(t, { withSeed: true });
  const baseline = await countOrders(db);
  assert.equal(baseline, 7);
  const originalCreate = privateNoGenerator.create;
  t.after(() => {
    privateNoGenerator.create = originalCreate;
  });

  let calls = 0;
  privateNoGenerator.create = () => {
    calls += 1;
    return "12345678-1234-4123-8123-123456789abc";
  };
  let res = await postOrder({ ...privateInput, departure: "bad" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    field: "departure",
    error: "出发日期无效",
  });
  assert.equal(calls, 0);
  assert.equal(await countOrders(db), baseline);

  privateNoGenerator.create = () => {
    throw Error("注入异常");
  };
  res = await postOrder(privateInput);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: "私域平台订单号生成失败",
  });
  assert.equal(await countOrders(db), baseline);

  for (const value of [
    "not-a-uuid",
    "12345678-1234-4123-8123-123456789ABC",
    "12345678-1234-1123-8123-123456789abc",
  ]) {
    privateNoGenerator.create = () => value;
    res = await postOrder(privateInput);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), {
      error: "私域平台订单号生成失败",
    });
  }
  assert.equal(await countOrders(db), baseline);

  const fixed = "12345678-1234-4123-8123-123456789abc";
  privateNoGenerator.create = () => fixed;
  const responses = await Promise.all([
    postOrder(privateInput),
    postOrder(privateInput),
  ]);
  const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 500]);
  const bodies = await Promise.all(responses.map((r) => r.json()));
  const failedIndex = responses[0].status === 500 ? 0 : 1;
  assert.deepEqual(bodies[failedIndex], {
    error: "私域平台订单号生成失败",
  });
  assert.equal(bodies[1 - failedIndex].data.platform_order_no, "SY-" + fixed);
  assert.equal(await countOrders(db), baseline + 1);
  const rows = await db.query(
    "SELECT platform_order_no FROM orders WHERE platform='私域'",
  );
  assert.deepEqual(rows.rows, [{ platform_order_no: "SY-" + fixed }]);

  const supplierInput = {
    name: "测试供应商",
    region: "全国",
    contact: "王",
    phone: "13800000088",
  };
  const supplierReq = () =>
    new Request("http://localhost/api/suppliers", {
      method: "POST",
      body: JSON.stringify(supplierInput),
      headers: { "content-type": "application/json", "x-role": "ops" },
    });
  res = await suppliers.POST(supplierReq());
  assert.equal(res.status, 201);
  res = await suppliers.POST(supplierReq());
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "供应商已存在" });
});

test("接口：私域编号顺序碰撞零额外写入且不自动重试", async (t) => {
  const db = await connectDb(t, { withSeed: true });
  const baseline = await countOrders(db);
  assert.equal(baseline, 7);
  const originalCreate = privateNoGenerator.create;
  t.after(() => {
    privateNoGenerator.create = originalCreate;
  });
  const fixed = "abcdef12-3456-4789-8abc-def012345678";
  let calls = 0;
  privateNoGenerator.create = () => {
    calls += 1;
    return fixed;
  };

  let res = await postOrder(privateInput);
  assert.equal(res.status, 201);
  const created = (await res.json()).data;
  assert.equal(created.platform, "私域");
  assert.equal(created.platform_order_no, "SY-" + fixed);
  assert.equal(calls, 1);
  assert.equal(await countOrders(db), baseline + 1);
  const before = await db.query("SELECT * FROM orders ORDER BY id");

  calls = 0;
  res = await postOrder({ ...privateInput, customer: "碰撞测试" });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: "私域平台订单号生成失败",
  });
  assert.equal(calls, 1, "碰撞失败不得自动重试");
  assert.equal(await countOrders(db), baseline + 1);
  const after = await db.query("SELECT * FROM orders ORDER BY id");
  assert.deepEqual(after.rows, before.rows);
  const duplicates = await db.query(
    "SELECT count(*)::int AS n FROM orders WHERE platform='私域' AND platform_order_no=$1",
    ["SY-" + fixed],
  );
  assert.equal(duplicates.rows[0].n, 1);
});
