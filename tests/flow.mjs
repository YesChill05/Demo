import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pool, orderClock } from "../lib/api.ts";
import * as orders from "../app/api/orders/route.ts";
import * as suppliers from "../app/api/suppliers/route.ts";
import { POST } from "../app/api/orders/[id]/[action]/route.ts";
test("销售录单 → 计调比价 → 销售跟进", async (t) => {
  const originalNow = orderClock.now;
  orderClock.now = () => new Date("2026-12-17T12:00:00Z");
  t.after(() => {
    orderClock.now = originalNow;
  });
  const db = new PGlite();
  t.after(() => db.close());
  pool.query = (sql, params) =>
    db.query(sql, params, { parsers: { 1082: (v) => v } });
  for (const file of ["schema", "seed", "schema", "seed"])
    await db.exec(readFileSync("db/" + file + ".sql", "utf8"));
  const req = (data, role = "ops") =>
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "x-role": role },
    });
  assert.equal((await (await orders.GET()).json()).data.length, 7);
  assert.equal((await (await suppliers.GET()).json()).data.length, 5);
  const supplier = {
    name: "测试",
    region: "全国",
    phone: "13800000088",
    contact: "王",
  };
  assert.equal((await suppliers.POST(req(supplier))).status, 201);
  assert.equal((await suppliers.POST(req(supplier))).status, 409);
  await assert.rejects(
    db.query("UPDATE suppliers SET name=$1 WHERE id=1", ["改名"]),
    /仅可新增/,
  );
  await assert.rejects(db.query("DELETE FROM suppliers"), /仅可新增/);
  const input = {
    platform: "飞猪",
    platform_order_no: "0012",
    customer: "陈",
    phone: "13900000000",
    departure: "2027-06-01",
    days: 3,
    travelers: 2,
    budget: 8000,
    destination: "南京",
  };
  assert.equal((await orders.POST(req(input))).status, 403);
  const order = (await (await orders.POST(req(input, "sales"))).json()).data;
  assert.equal(order.departure, input.departure);
  assert.equal(order.platform, "飞猪");
  assert.equal(order.platform_order_no, "0012");
  const act = (action, data, role) =>
    POST(req(data, role), {
      params: Promise.resolve({ id: String(order.id), action }),
    });
  const quotes = [1, 2, 3].map((supplierId) => ({
    supplierId,
    price: 5000 + supplierId,
  }));
  const assign = { quotes, selected: 2 };
  assert.equal(
    (await act("complete", { feedback: "ok" }, "sales")).status,
    409,
  );
  for (const ids of [
    [1, 2],
    [1, 2, 2],
    [1, 2, 999],
  ])
    assert.equal(
      (
        await act("assign", {
          quotes: ids.map((supplierId) => ({ supplierId, price: 100 })),
          selected: 2,
        })
      ).status,
      400,
    );
  assert.equal((await act("assign", assign, "sales")).status, 403);
  assert.equal((await (await act("assign", assign)).json()).data.selected, 2);
  assert.equal((await act("assign", assign)).status, 409);
  assert.equal(
    (await (await act("complete", { feedback: "已确认" }, "sales")).json()).data
      .status,
    "done",
  );
});
