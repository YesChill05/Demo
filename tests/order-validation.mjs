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
const privateNoRe =
  /^SY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const beforeMidnight = "2026-12-17T15:59:59Z";
const afterMidnight = "2026-12-17T16:00:00Z";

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
const orderRequest = (data, role = "sales") =>
  new Request("http://localhost/api/orders", {
    method: "POST",
    body: JSON.stringify(data),
    headers: { "content-type": "application/json", "x-role": role },
  });
const postOrder = (data, role) => orders.POST(orderRequest(data, role));
const countOrders = async (db) =>
  Number((await db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n);
async function snapshot(db) {
  const res = await orders.GET();
  assert.equal(res.status, 200);
  const list = (await res.json()).data;
  const result = await db.query("SELECT id FROM orders ORDER BY id");
  return {
    ids: list.map((order) => order.id).sort((a, b) => a - b),
    count: result.rows.length,
  };
}
function makePrivate(overrides = {}, remove = []) {
  const input = { ...privateInput, ...overrides };
  for (const key of remove) delete input[key];
  return input;
}

test("共享校验：北京时间边界、日期与电话规则", () => {
  assert.equal(beijingDate(new Date(beforeMidnight)), "2026-12-17");
  assert.equal(beijingDate(new Date("2026-12-17T15:59:59.999Z")), "2026-12-17");
  assert.equal(beijingDate(new Date(afterMidnight)), "2026-12-18");
  const pageNow = new Date(beforeMidnight);
  assert.deepEqual(validateDeparture("2026-12-18", pageNow), {
    ok: true,
    value: "2026-12-18",
  });
  assert.deepEqual(validateDeparture(" 2026-12-18 ", pageNow), {
    ok: true,
    value: "2026-12-18",
  });
  assert.deepEqual(validateDeparture("2026-12-19", pageNow), {
    ok: true,
    value: "2026-12-19",
  });
  for (const value of ["2026-12-16", "2026-12-17"]) {
    assert.deepEqual(validateDeparture(value, pageNow), {
      ok: false,
      field: "departure",
      error: departureMessages.notTomorrow,
    });
  }
  for (const value of [
    undefined,
    null,
    20261218,
    "",
    "   ",
    "2026-12-1",
    "2026/12/18",
    "2026-02-29",
    "2027-02-29",
    "2026-13-01",
    "2026-12-32",
    "2026-00-10",
    "2026-12-00",
    "2026-12-18T00:00:00Z",
    "invalid",
  ]) {
    assert.deepEqual(validateDeparture(value, pageNow), {
      ok: false,
      field: "departure",
      error: departureMessages.invalid,
    });
  }
  const serverNow = new Date(afterMidnight);
  assert.deepEqual(validateDeparture("2026-12-18", serverNow), {
    ok: false,
    field: "departure",
    error: departureMessages.notTomorrow,
  });
  assert.deepEqual(validateDeparture("2026-12-19", serverNow), {
    ok: true,
    value: "2026-12-19",
  });

  for (const [input, value] of [
    ["13900000000", "13900000000"],
    [" 139 0000 0000 ", "139 0000 0000"],
    ["138-0000-0000", "138-0000-0000"],
    ["+61 400 000 000", "+61 400 000 000"],
    [" +61400000000 ", "+61400000000"],
    ["+61 400-000-000", "+61 400-000-000"],
    ["+86 139 0000 0000", "+86 139 0000 0000"],
    ["+44 20 7946 0958", "+44 20 7946 0958"],
  ]) {
    assert.deepEqual(validatePhone(input), { ok: true, value });
  }
  for (const value of [
    undefined,
    null,
    13900000000,
    "",
    "   ",
    "123456",
    "1390000000",
    "139000000000",
    "8613900000000",
    "1390000000a",
    "abcdefghij",
    "+61",
    "+61 12345",
    "+61123456",
    "+999123456789",
    "+4402079460958",
    "++61400000000",
    "61+400000000",
    "139\t00000000",
    "139\u00a000000000",
    "1".repeat(26),
    "0013900000000",
  ]) {
    assert.deepEqual(validatePhone(value), {
      ok: false,
      field: "phone",
      error: phoneMessage,
    });
  }
});

test("接口：日期与电话无效输入返回 field、零写入且不生成私域号", async (t) => {
  const db = await connectDb(t);
  useClock(t, beforeMidnight);
  const originalCreate = privateNoGenerator.create;
  let calls = 0;
  privateNoGenerator.create = () => {
    calls += 1;
    return "12345678-1234-4123-8123-123456789abc";
  };
  t.after(() => {
    privateNoGenerator.create = originalCreate;
  });

  const departureCases = [
    [undefined, departureMessages.invalid],
    [null, departureMessages.invalid],
    [20261218, departureMessages.invalid],
    ["", departureMessages.invalid],
    ["   ", departureMessages.invalid],
    ["2026-12-1", departureMessages.invalid],
    ["2026/12/18", departureMessages.invalid],
    ["2026-02-29", departureMessages.invalid],
    ["2027-02-29", departureMessages.invalid],
    ["2026-13-01", departureMessages.invalid],
    ["2026-12-32", departureMessages.invalid],
    ["2026-12-18T00:00:00Z", departureMessages.invalid],
    ["2026-12-16", departureMessages.notTomorrow],
    ["2026-12-17", departureMessages.notTomorrow],
  ];
  for (const [value, error] of departureCases) {
    const before = await snapshot(db);
    const input = makePrivate();
    if (value === undefined) delete input.departure;
    else input.departure = value;
    const res = await postOrder(input);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { field: "departure", error });
    assert.equal(calls, 0);
    assert.deepEqual(await snapshot(db), before);
  }

  const phoneCases = [
    undefined,
    null,
    13900000000,
    "",
    "   ",
    "123456",
    "1390000000",
    "8613900000000",
    "1390000000a",
    "abcdefghij",
    "+61",
    "+61 12345",
    "+61123456",
    "+999123456789",
    "+4402079460958",
    "++61400000000",
    "61+400000000",
    "139\t00000000",
    "139\u00a000000000",
    "1".repeat(26),
  ];
  for (const value of phoneCases) {
    const before = await snapshot(db);
    const input = makePrivate();
    if (value === undefined) delete input.phone;
    else input.phone = value;
    const res = await postOrder(input);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      field: "phone",
      error: phoneMessage,
    });
    assert.equal(calls, 0);
    assert.deepEqual(await snapshot(db), before);
  }

  const precedenceCases = [
    [
      makePrivate({ departure: "bad", phone: "123456" }, ["platform"]),
      { error: "请选择平台" },
    ],
    [
      makePrivate({ platform: "飞猪", departure: "bad", phone: "123456" }, [
        "platform_order_no",
      ]),
      { error: "请填写平台订单号" },
    ],
    [
      makePrivate({
        platform_order_no: null,
        departure: "bad",
        phone: "123456",
      }),
      { error: "私域平台订单号由系统生成" },
    ],
    [
      makePrivate(
        {
          platform: "飞猪",
          platform_order_no: "0012",
          departure: "bad",
          phone: "123456",
        },
        ["customer"],
      ),
      { field: "departure", error: departureMessages.invalid },
    ],
    [
      makePrivate(
        { platform: "飞猪", platform_order_no: "0012", phone: "123456" },
        ["customer"],
      ),
      { field: "phone", error: phoneMessage },
    ],
    [makePrivate({ customer: undefined }), { error: "请检查必填项及字段长度" }],
  ];
  for (const [input, expected] of precedenceCases) {
    if (input.customer === undefined) delete input.customer;
    const before = await snapshot(db);
    const res = await postOrder(input);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), expected);
    assert.equal(calls, 0);
    assert.deepEqual(await snapshot(db), before);
  }
  assert.equal(await countOrders(db), 0);
});

test("接口：日期与电话有效输入 201、仅增一单并原值回读", async (t) => {
  const db = await connectDb(t);
  useClock(t, beforeMidnight);
  const cases = [
    {
      platform: "飞猪",
      platform_order_no: "0012",
      departure: "  2026-12-18  ",
      expectedDeparture: "2026-12-18",
      phone: "13900000000",
      expectedPhone: "13900000000",
    },
    {
      platform: "携程",
      platform_order_no: "0012",
      departure: "2026-12-18",
      expectedDeparture: "2026-12-18",
      phone: "139 0000 0000",
      expectedPhone: "139 0000 0000",
    },
    {
      platform: "飞猪",
      platform_order_no: "0020",
      departure: "2026-12-19",
      expectedDeparture: "2026-12-19",
      phone: "138-0000-0000",
      expectedPhone: "138-0000-0000",
    },
    {
      platform: "飞猪",
      platform_order_no: "0021",
      departure: "2026-12-20",
      expectedDeparture: "2026-12-20",
      phone: " +61 400 000 000 ",
      expectedPhone: "+61 400 000 000",
    },
    {
      platform: "携程",
      platform_order_no: "0022",
      departure: "2026-12-21",
      expectedDeparture: "2026-12-21",
      phone: "+61400000000",
      expectedPhone: "+61400000000",
    },
    {
      platform: "飞猪",
      platform_order_no: "0023",
      departure: "2026-12-22",
      expectedDeparture: "2026-12-22",
      phone: "+86 139 0000 0000",
      expectedPhone: "+86 139 0000 0000",
    },
    {
      platform: "飞猪",
      platform_order_no: "0024",
      departure: "2026-12-23",
      expectedDeparture: "2026-12-23",
      phone: "+44 20 7946 0958",
      expectedPhone: "+44 20 7946 0958",
    },
    {
      platform: "私域",
      departure: "2026-12-24",
      expectedDeparture: "2026-12-24",
      phone: "+61 400-000-000",
      expectedPhone: "+61 400-000-000",
    },
  ];
  for (const item of cases) {
    const before = await snapshot(db);
    const input = makePrivate({
      platform: item.platform,
      departure: item.departure,
      phone: item.phone,
      customer: "测试" + item.platform_order_no,
    });
    if (item.platform === "私域") delete input.platform_order_no;
    else input.platform_order_no = item.platform_order_no;
    const res = await postOrder(input);
    assert.equal(res.status, 201);
    const created = (await res.json()).data;
    assert.equal(created.platform, item.platform);
    assert.equal(created.departure, item.expectedDeparture);
    assert.equal(created.phone, item.expectedPhone);
    if (item.platform === "私域") {
      assert.match(created.platform_order_no, privateNoRe);
    } else {
      assert.equal(created.platform_order_no, item.platform_order_no);
    }
    const after = await snapshot(db);
    assert.equal(after.count, before.count + 1);
    assert.deepEqual(
      after.ids,
      [...before.ids, created.id].sort((a, b) => a - b),
    );
    const list = (await (await orders.GET()).json()).data;
    assert.equal(list.length, after.count);
    const saved = list.find((order) => order.id === created.id);
    assert.equal(saved.platform, item.platform);
    assert.equal(saved.platform_order_no, created.platform_order_no);
    assert.equal(saved.departure, item.expectedDeparture);
    assert.equal(saved.phone, item.expectedPhone);
    assert.equal(saved.customer, "测试" + item.platform_order_no);
  }
});

test("跨北京时间午夜：页面通过后服务端复验拒绝且零写入", async (t) => {
  const db = await connectDb(t);
  const clock = useClock(t, beforeMidnight);
  assert.deepEqual(validateDeparture("2026-12-18", new Date(beforeMidnight)), {
    ok: true,
    value: "2026-12-18",
  });
  let before = await snapshot(db);
  let res = await postOrder(makePrivate({ departure: "2026-12-18" }));
  assert.equal(res.status, 201);
  let after = await snapshot(db);
  assert.equal(after.count, before.count + 1);

  const originalCreate = privateNoGenerator.create;
  let calls = 0;
  privateNoGenerator.create = () => {
    calls += 1;
    return "12345678-1234-4123-8123-123456789abc";
  };
  t.after(() => {
    privateNoGenerator.create = originalCreate;
  });
  clock.set(afterMidnight);
  before = await snapshot(db);
  res = await postOrder(
    makePrivate({
      departure: "2026-12-18",
      now: "2026-12-17T15:00:00Z",
      today: "2026-12-17",
    }),
  );
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    field: "departure",
    error: departureMessages.notTomorrow,
  });
  assert.equal(calls, 0);
  assert.deepEqual(await snapshot(db), before);

  res = await postOrder(makePrivate({ departure: "2026-12-19" }));
  assert.equal(res.status, 201);
  after = await snapshot(db);
  assert.equal(after.count, before.count + 1);
});

test("回归：供应商电话原规则、历史单查询与回填完成不受影响", async (t) => {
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
  assert.equal(list.length, 8);
  const legacy = list.find((order) => order.id === legacyId);
  assert.equal(legacy.phone, "123456");
  assert.equal(legacy.departure, "2020-01-01");
  assert.equal(legacy.platform, null);
  assert.equal(legacy.platform_order_no, null);

  const supplierRequest = (data) =>
    new Request("http://localhost/api/suppliers", {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "content-type": "application/json", "x-role": "ops" },
    });
  let res = await suppliers.POST(
    supplierRequest({
      name: "旧规则供应商",
      region: "全国",
      contact: "王",
      phone: "123456",
    }),
  );
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.phone, "123456");
  res = await suppliers.POST(
    supplierRequest({
      name: "错误电话供应商",
      region: "全国",
      contact: "王",
      phone: "abc",
    }),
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

  const actionRequest = (data, role) =>
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "content-type": "application/json", "x-role": role },
    });
  const act = (action, data, role) =>
    orderAction(actionRequest(data, role), {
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
  assert.equal((await res.json()).data.status, "quoted");
  res = await act("complete", { feedback: "历史单已完成" }, "sales");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.status, "done");
});
