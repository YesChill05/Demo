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

test("工作台表单联调：录单弹窗与平台字段", async (t) => {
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
  let confirmResult = true;
  let confirmCalls = 0;
  let confirmMessage = "";
  window.confirm = (message) => {
    confirmCalls += 1;
    confirmMessage = String(message);
    return confirmResult;
  };
  let requests = 0;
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
      requests += 1;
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
  const setField = (name, value) => {
    const field = document.querySelector('[name="' + name + '"]');
    assert.ok(field, "找不到字段 " + name);
    const proto =
      field.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(
      field,
      String(value),
    );
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const fill = (data) => {
    act(() => {
      for (const [name, value] of Object.entries(data)) setField(name, value);
    });
  };
  const rows = () => [...document.querySelectorAll("tbody tr")];
  const row = () => rows()[0].textContent;
  const cells = (index = 0) => [...rows()[index].querySelectorAll("td")];

  await run(() => root.render(createElement(Home)));
  assert.equal(rows().length, 7);
  const headers = [...document.querySelectorAll("thead th")].map(
    (th) => th.textContent,
  );
  assert.ok(headers.includes("平台标识"));
  assert.ok(headers.includes("平台订单号"));
  assert.match(cells()[0].textContent, /XZ00007/);
  assert.equal(cells()[1].textContent, "—");
  assert.equal(cells()[2].textContent, "—");

  // 历史缺值在详情逐项显示“—”，未修改时关闭不弹确认。
  await click("跟进客户");
  assert.equal(document.querySelector("dialog").open, true);
  const legacySummary = document.querySelector(".summary").textContent;
  assert.match(legacySummary, /平台标识\s*—/);
  assert.match(legacySummary, /平台订单号\s*—/);
  await click("取消");
  assert.equal(document.querySelector("dialog").open, false);
  assert.equal(confirmCalls, 0);

  // 原地打开弹窗，地址与背景列表保持不变。
  const beforeUrl = window.location.href;
  await click("新增订单");
  let dialog = document.querySelector("dialog");
  assert.equal(document.querySelectorAll("dialog").length, 1);
  assert.equal(dialog.open, true);
  assert.equal(window.location.href, beforeUrl);
  assert.equal(rows().length, 7);
  assert.ok(document.querySelector("main table"), "背景列表应保留");
  assert.equal(document.querySelectorAll("dialog table").length, 0);
  const platformInput = dialog.querySelector('[name="platform"]');
  const noInput = dialog.querySelector('[name="platform_order_no"]');
  assert.equal(platformInput.type, "text");
  assert.equal(noInput.type, "text");
  assert.match(platformInput.closest("label").textContent, /平台标识/);
  assert.match(noInput.closest("label").textContent, /平台订单号/);
  assert.ok(dialog.querySelector(".content"));
  assert.ok(
    [...dialog.querySelectorAll("button")].some(
      (b) => b.textContent === "提交订单",
    ),
  );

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
  const invalidCases = [
    [
      "同时未填平台订单号与平台标识",
      { platform: "", platform_order_no: "" },
      "请填写平台订单号",
    ],
    [
      "删除平台订单号",
      { platform: "平台甲", platform_order_no: "" },
      "请填写平台订单号",
    ],
    [
      "平台订单号全空格",
      { platform: "平台甲", platform_order_no: "   " },
      "请填写平台订单号",
    ],
    [
      "仅填平台订单号",
      { platform: "", platform_order_no: "0012" },
      "请填写平台标识",
    ],
    [
      "平台标识全空格",
      { platform: "   ", platform_order_no: "0012" },
      "请填写平台标识",
    ],
  ];
  const requestsBeforeInvalid = requests;
  for (const [label, patch, message] of invalidCases) {
    fill({ ...base, ...patch });
    await click("提交订单");
    dialog = document.querySelector("dialog");
    assert.equal(
      dialog.querySelector(".content [role=alert]")?.textContent,
      message,
      label,
    );
    assert.equal(dialog.open, true, label);
    assert.equal(rows().length, 7, label);
    assert.equal(requests, requestsBeforeInvalid, label + " 不应写入记录");
    assert.equal(
      dialog.querySelector('[name="customer"]').value,
      "测试甲",
      label,
    );
    assert.equal(
      dialog.querySelector('[name="platform"]').value,
      String(patch.platform),
      label + " 应保留平台标识输入",
    );
    assert.equal(
      dialog.querySelector('[name="platform_order_no"]').value,
      String(patch.platform_order_no),
      label + " 应保留平台订单号输入",
    );
  }

  // 任一关闭路径都要确认；取消放弃保持弹窗打开并保留输入。
  fill({ ...base, platform: "  平台甲  ", platform_order_no: "  0012  " });
  const assertDraftKept = () => {
    const open = document.querySelector("dialog");
    assert.equal(open.open, true);
    assert.equal(open.querySelector('[name="customer"]').value, "测试甲");
    assert.equal(
      open.querySelector('[name="platform"]').value,
      "  平台甲  ",
    );
    assert.equal(
      open.querySelector('[name="platform_order_no"]').value,
      "  0012  ",
    );
  };
  confirmResult = false;
  confirmCalls = 0;
  await run(() => document.querySelector('button[aria-label="关闭"]').click());
  assert.equal(confirmCalls, 1);
  assert.ok(confirmMessage);
  assertDraftKept();
  await click("取消");
  assert.equal(confirmCalls, 2);
  assertDraftKept();
  await run(() => {
    const event = new window.Event("cancel", {
      bubbles: true,
      cancelable: true,
    });
    document.querySelector("dialog").dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  });
  assert.equal(confirmCalls, 3);
  assertDraftKept();

  confirmResult = true;
  await click("取消");
  assert.equal(confirmCalls, 4);
  assert.equal(document.querySelector("dialog").open, false);
  assert.equal(rows().length, 7);

  // 合法提交：仅 trim 首尾，保留前导零，成功后显示内部编号。
  await click("新增订单");
  fill({
    ...base,
    platform: "  平台甲  ",
    platform_order_no: "  0012  ",
  });
  const confirmsBeforeSubmit = confirmCalls;
  await click("提交订单");
  assert.equal(confirmCalls, confirmsBeforeSubmit, "成功提交不应触发放弃确认");
  assert.equal(document.querySelector("dialog").open, false);
  assert.equal(rows().length, 8);
  const status = document.querySelector('[role="status"]');
  assert.ok(status);
  assert.match(status.textContent, /XZ00008/);
  let first = cells();
  assert.match(first[0].textContent, /墨尔本/);
  assert.match(first[0].textContent, /XZ00008/);
  assert.equal(first[1].textContent, "平台甲");
  assert.equal(first[2].textContent, "0012");
  assert.equal(first[3].textContent, "测试甲");
  assert.match(row(), /待计调/);

  // 计调刷新后同时看到内部编号、平台和平台订单号。
  await click("计调");
  await run(() => document.querySelector('button[aria-label="刷新"]').click());
  first = cells();
  assert.match(first[0].textContent, /XZ00008/);
  assert.equal(first[1].textContent, "平台甲");
  assert.equal(first[2].textContent, "0012");

  await click("比价回填");
  fill({ p1: 6100, p2: 6000, p3: 6400, remark: "含门票" });
  act(() => {
    document.querySelector('[name=selected][value="2"]').click();
  });
  await click("确认回填");
  assert.match(row(), /待销售跟进/);
  assert.equal(cells()[1].textContent, "平台甲");
  assert.equal(cells()[2].textContent, "0012");

  await click("销售");
  await click("跟进客户");
  assert.match(document.querySelector("dialog").textContent, /含门票/);
  const summary = document.querySelector(".summary").textContent;
  assert.match(summary, /平台标识\s*平台甲/);
  assert.match(summary, /平台订单号\s*0012/);
  fill({ feedback: "已确认" });
  await click("完成跟进");
  assert.match(row(), /已完成/);
  first = cells();
  assert.match(first[0].textContent, /XZ00008/);
  assert.equal(first[1].textContent, "平台甲");
  assert.equal(first[2].textContent, "0012");
});
