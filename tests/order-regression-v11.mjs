import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pool, privateNoGenerator, orderClock } from "../lib/api.ts";
import {
  beijingDate,
  departureMessages,
  phoneMessage,
  validateDeparture,
  validatePhone,
} from "../lib/order-validation.ts";
import * as orders from "../app/api/orders/route.ts";
import * as suppliers from "../app/api/suppliers/route.ts";
import { POST as orderAction } from "../app/api/orders/[id]/[action]/route.ts";

const schema = readFileSync("db/schema.sql", "utf8");
const seed = readFileSync("db/seed.sql", "utf8");
const privateInput = {
  platform: "私域",
  customer: "测试甲",
  phone: "+61 400 000 000",
  destination: "墨尔本",
  departure: "2026-12-18",
  days: 1,
  travelers: 2,
  budget: 8000,
  needs: "备注带行李",
};

async function connectDb(t, { withSeed = false } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  pool.query = (sql, params) =>
    db.query(sql, params, { parsers: { 1082: (value) => value } });
  await db.exec(schema);
  if (withSeed) await db.exec(seed);
  return db;
}
function useClock(t, initial) {
  const original = orderClock.now;
  const clock = {
    set(value) {
      orderClock.now = () => new Date(value);
    },
  };
  clock.set(initial);
  t.after(() => {
    orderClock.now = original;
  });
  return clock;
}
function spyPrivateGenerator(t, values = []) {
  const original = privateNoGenerator.create;
  const state = { calls: 0 };
  privateNoGenerator.create = () => {
    const value = values[state.calls] ?? original();
    state.calls += 1;
    return value;
  };
  t.after(() => {
    privateNoGenerator.create = original;
  });
  return state;
}
const orderRequest = (data, role = "sales") =>
  new Request("http://localhost/api/orders", {
    method: "POST",
    body: JSON.stringify(data),
    headers: { "content-type": "application/json", "x-role": role },
  });
const postOrder = (data, role) => orders.POST(orderRequest(data, role));
async function snapshot(db) {
  const res = await orders.GET();
  assert.equal(res.status, 200);
  const list = (await res.json()).data;
  const rows = await db.query("SELECT * FROM orders ORDER BY id");
  return {
    list,
    rows: rows.rows,
    ids: list.map((order) => order.id).sort((a, b) => a - b),
    count: rows.rows.length,
  };
}
function makePrivate(overrides = {}, remove = []) {
  const input = { ...privateInput, ...overrides };
  for (const key of remove) delete input[key];
  return input;
}

test("跨北京时间午夜跨年与闰年边界：客户端旧日通过后服务端复验拒绝且零写入", async (t) => {
  const db = await connectDb(t);
  const clock = useClock(t, "2026-12-31T15:59:59.999Z");
  const generator = spyPrivateGenerator(t, [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
  ]);

  assert.equal(beijingDate(new Date("2026-12-31T15:59:59.999Z")), "2026-12-31");
  assert.equal(beijingDate(new Date("2026-12-31T16:00:00.000Z")), "2027-01-01");
  assert.equal(beijingDate(new Date("2028-02-28T15:59:59.999Z")), "2028-02-28");
  assert.equal(beijingDate(new Date("2028-02-28T16:00:00.000Z")), "2028-02-29");
  assert.deepEqual(
    validateDeparture("2027-01-01", new Date("2026-12-31T15:59:59.999Z")),
    { ok: true, value: "2027-01-01" },
  );
  assert.deepEqual(
    validateDeparture("2027-01-01", new Date("2026-12-31T16:00:00.000Z")),
    { ok: false, field: "departure", error: departureMessages.notTomorrow },
  );
  assert.deepEqual(
    validateDeparture("2028-02-29", new Date("2028-02-28T16:00:00.000Z")),
    { ok: false, field: "departure", error: departureMessages.notTomorrow },
  );
  assert.deepEqual(
    validateDeparture("2028-03-01", new Date("2028-02-28T16:00:00.000Z")),
    { ok: true, value: "2028-03-01" },
  );

  let res = await postOrder(
    makePrivate({ departure: "2027-01-01", phone: "139 0000 0000" }),
  );
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.departure, "2027-01-01");
  assert.equal(generator.calls, 1);

  clock.set("2026-12-31T16:00:00.000Z");
  const before = await snapshot(db);
  const callsBeforeReject = generator.calls;
  res = await postOrder(
    makePrivate({
      departure: "2027-01-01",
      now: "2026-12-31T15:59:59Z",
      today: "2026-12-31",
    }),
  );
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    field: "departure",
    error: departureMessages.notTomorrow,
  });
  assert.equal(generator.calls, callsBeforeReject);
  assert.deepEqual(await snapshot(db), before);

  res = await postOrder(makePrivate({ departure: "2027-01-02" }));
  assert.equal(res.status, 201);
  const after = await snapshot(db);
  assert.equal(after.count, before.count + 1);
  assert.equal(generator.calls, callsBeforeReject + 1);
  assert.equal((await res.json()).data.departure, "2027-01-02");
});

test("国际号码原文回读与无效日期电话新增输入逐例 400 零写入", async (t) => {
  const db = await connectDb(t);
  useClock(t, "2026-12-17T12:00:00Z");
  const generator = spyPrivateGenerator(t, [
    "33333333-3333-4333-8333-333333333333",
    "44444444-4444-4444-8444-444444444444",
    "55555555-5555-4555-8555-555555555555",
  ]);

  for (const [departure, error] of [
    ["", departureMessages.invalid],
    ["2026-02-30", departureMessages.invalid],
    ["2026-12-18T00:00:00Z", departureMessages.invalid],
    ["2026-12-16", departureMessages.notTomorrow],
    ["2026-12-17", departureMessages.notTomorrow],
  ]) {
    const before = await snapshot(db);
    const res = await postOrder(
      makePrivate({ departure, phone: "139 0000 0000" }),
    );
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { field: "departure", error });
    assert.equal(generator.calls, 0);
    assert.deepEqual(await snapshot(db), before);
  }

  for (const phone of [
    "",
    "+61 (0) 400 000 000",
    "＋61 400 000 000",
    "61 400 000 000",
    "139 0000 0000 0",
    "13900000000a",
  ]) {
    const before = await snapshot(db);
    const res = await postOrder(
      makePrivate({ departure: "2026-12-18", phone }),
    );
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      field: "phone",
      error: phoneMessage,
    });
    assert.equal(generator.calls, 0);
    assert.deepEqual(await snapshot(db), before);
  }

  const precedence = [
    [
      makePrivate(
        {
          platform: "飞猪",
          platform_order_no: "0012",
          departure: "2026-12-17",
          phone: "123456",
        },
        ["customer"],
      ),
      { field: "departure", error: departureMessages.notTomorrow },
    ],
    [
      makePrivate(
        {
          platform: "飞猪",
          platform_order_no: "0012",
          departure: "2026-12-18",
          phone: "123456",
        },
        ["customer"],
      ),
      { field: "phone", error: phoneMessage },
    ],
    [
      makePrivate({
        platform: "飞猪",
        platform_order_no: "0012",
        departure: "2026-12-18",
        phone: "139 0000 0000",
        customer: "",
      }),
      { error: "请检查必填项及字段长度" },
    ],
  ];
  for (const [input, expected] of precedence) {
    const before = await snapshot(db);
    const res = await postOrder(input);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), expected);
    assert.equal(generator.calls, 0);
    assert.deepEqual(await snapshot(db), before);
  }

  for (const [input, expectedPhone, platform, platformNo] of [
    [
      makePrivate({
        platform: "飞猪",
        platform_order_no: "0012",
        phone: "  +61 400-000-000  ",
        departure: " 2026-12-18 ",
      }),
      "+61 400-000-000",
      "飞猪",
      "0012",
    ],
    [
      makePrivate({
        platform: "携程",
        platform_order_no: "0020",
        phone: "+86 139 0000 0000",
      }),
      "+86 139 0000 0000",
      "携程",
      "0020",
    ],
    [makePrivate({ phone: "139 0000 0000" }), "139 0000 0000", "私域", null],
  ]) {
    const before = await snapshot(db);
    const res = await postOrder(input);
    assert.equal(res.status, 201);
    const created = (await res.json()).data;
    assert.equal(created.phone, expectedPhone);
    assert.equal(created.platform, platform);
    assert.equal(created.departure, "2026-12-18");
    if (platformNo === null) assert.match(created.platform_order_no, /^SY-/);
    else assert.equal(created.platform_order_no, platformNo);
    const after = await snapshot(db);
    assert.equal(after.count, before.count + 1);
    assert.deepEqual(
      after.ids,
      [...before.ids, created.id].sort((a, b) => a - b),
    );
    const saved = after.list.find((order) => order.id === created.id);
    assert.equal(saved.phone, expectedPhone);
    assert.equal(saved.departure, "2026-12-18");
    assert.equal(saved.platform, platform);
    assert.equal(saved.platform_order_no, created.platform_order_no);
    const row = await db.query(
      "SELECT phone, departure::text AS departure FROM orders WHERE id=$1",
      [created.id],
    );
    assert.equal(row.rows[0].phone, expectedPhone);
    assert.equal(row.rows[0].departure, "2026-12-18");
  }
  assert.equal(await snapshot(db).then((s) => s.count), 3);
});

test("回归：供应商原电话规则、历史旧单与无 field 错误保持原状", async (t) => {
  const db = await connectDb(t, { withSeed: true });
  useClock(t, "2026-12-17T12:00:00Z");
  let list = (await (await orders.GET()).json()).data;
  assert.equal(list.length, 7);
  assert.ok(
    list.every(
      (order) => order.platform === null && order.platform_order_no === null,
    ),
  );
  const inserted = await db.query(
    "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,needs) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    ["历史旧单", "123456", "杭州", "2020-01-01", 3, 2, 8000, ""],
  );
  const legacyId = inserted.rows[0].id;
  list = (await (await orders.GET()).json()).data;
  const legacy = list.find((order) => order.id === legacyId);
  assert.equal(legacy.phone, "123456");
  assert.equal(legacy.departure, "2020-01-01");
  assert.equal(legacy.platform, null);
  assert.equal(legacy.platform_order_no, null);

  const supplierInput = {
    name: "旧规则供应商",
    region: "全国",
    contact: "王",
    phone: "123456",
  };
  const supplierReq = (data) =>
    new Request("http://localhost/api/suppliers", {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "content-type": "application/json", "x-role": "ops" },
    });
  let res = await suppliers.POST(supplierReq(supplierInput));
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.phone, "123456");
  res = await suppliers.POST(
    supplierReq({ ...supplierInput, name: "错误电话供应商", phone: "abc" }),
  );
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "联系电话格式错误" });

  const before = await snapshot(db);
  res = await postOrder(
    makePrivate({
      platform: "飞猪",
      platform_order_no: "0099",
      phone: "123456",
    }),
  );
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    field: "phone",
    error: phoneMessage,
  });
  assert.deepEqual(await snapshot(db), before);

  const actionReq = (data, role) =>
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "content-type": "application/json", "x-role": role },
    });
  const act = (action, data, role) =>
    orderAction(actionReq(data, role), {
      params: Promise.resolve({ id: String(legacyId), action }),
    });
  res = await act(
    "assign",
    {
      quotes: [1, 2, 3].map((supplierId) => ({
        supplierId,
        price: 5000 + supplierId,
      })),
      selected: 1,
    },
    "ops",
  );
  assert.equal(res.status, 200);
  res = await act("complete", { feedback: "历史单已完成" }, "sales");
  assert.equal(res.status, 200);
  const completed = (await res.json()).data;
  assert.equal(completed.status, "done");
  assert.equal(completed.phone, "123456");
  assert.equal(completed.departure, "2020-01-01");

  assert.deepEqual(validatePhone("123456"), {
    ok: false,
    field: "phone",
    error: phoneMessage,
  });
});
