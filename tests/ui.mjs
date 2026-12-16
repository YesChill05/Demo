import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { JSDOM } from "jsdom";
import { createElement, act } from "react";

import { pool } from "../lib/api.ts";
import * as orders from "../app/api/orders/route.ts";
import * as suppliers from "../app/api/suppliers/route.ts";
import { POST } from "../app/api/orders/[id]/[action]/route.ts";
import Home from "../app/page.tsx";

test("工作台表单联调", async (t) => {
  const db = new Worker(new URL("./database.js", import.meta.url));
  t.after(() => db.terminate());
  let seq = 0;
  pool.query = (sql, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      function receive(msg) {
        if (msg.id !== id) return;
        db.off("message", receive);
        if (msg.error) reject(Error(msg.error));
        else resolve(msg);
      }
      db.on("message", receive);
      db.postMessage({ sql, params, id });
    });
  const { window } = new JSDOM('<main id="root"></main>', {
    url: "http://localhost",
  });
  const { document, FormData } = window;
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const pending = [];
  function dispatch(path, init) {
    const req = new Request("http://localhost" + path, init);
    if (path === "/api/orders") return orders[req.method](req);
    if (path === "/api/suppliers") return suppliers[req.method](req);
    const [, , , id, action] = path.split("/");
    return POST(req, { params: Promise.resolve({ id, action }) });
  }
  Object.assign(globalThis, {
    window,
    document,
    FormData,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch(...args) {
      const promise = dispatch(...args);
      pending.push(promise);
      return promise;
    },
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("#root"));
  t.after(async () => {
    await act(() => root.unmount());
    window.close();
  });
  async function run(fn) {
    await act(async () => {
      fn();
    });
    await act(async () => {
      await Promise.all(pending.splice(0));
    });
  }
  const click = (label) =>
    run(() => {
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.textContent === label,
      );
      assert.ok(
        button && !button.disabled,
        label + " " + document.body.textContent,
      );
      button.click();
    });
  const fill = (data) => {
    for (const [name, value] of Object.entries(data))
      document.querySelector('[name="' + name + '"]').value = value;
  };
  await run(() => root.render(createElement(Home)));
  await click("新增订单");
  fill({
    customer: "测试客户",
    phone: "13900000000",
    departure: "2027-06-01",
    days: 3,
    travelers: 2,
    budget: 8000,
    destination: "南京",
  });
  await click("提交订单");
  const row = () => document.querySelector("tbody tr").textContent;
  assert.match(row(), /测试客户.*待计调/);
  await click("计调");
  await click("比价回填");
  fill({ p1: 6100, p2: 6000, p3: 6400, remark: "含门票" });
  document.querySelector('[name=selected][value="2"]').click();
  await click("确认回填");
  assert.match(row(), /待销售跟进/);
  await click("销售");
  await click("跟进客户");
  assert.match(document.querySelector("dialog").textContent, /含门票/);
  fill({ feedback: "已确认" });
  await click("完成跟进");
  assert.match(row(), /已完成/);
});
