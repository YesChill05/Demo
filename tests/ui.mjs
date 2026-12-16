import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { JSDOM } from "jsdom";
import { createElement, act } from "react";

import { pool } from "../lib/api.ts";
import { privateOrderNo } from "../lib/private-order-no.ts";
import * as orders from "../app/api/orders/route.ts";
import * as suppliers from "../app/api/suppliers/route.ts";
import { POST } from "../app/api/orders/[id]/[action]/route.ts";
import Home from "../app/page.tsx";

const privatePattern =
  /^SY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test("工作台表单联调：录单弹窗与 v2 平台单选", async (t) => {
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
  const orderPosts = [];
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
      const [path, init] = args;
      if (path === "/api/orders" && init?.method === "POST")
        orderPosts.push(JSON.parse(String(init.body)));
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
    const next = String(value);
    if (field.tagName === "SELECT") {
      field.value = next;
      field.dispatchEvent(new window.Event("change", { bubbles: true }));
      return;
    }
    const proto =
      field.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, next);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const fill = (data) => {
    for (const [name, value] of Object.entries(data))
      act(() => {
        setField(name, value);
      });
  };
  const rows = () => [...document.querySelectorAll("tbody tr")];
  const row = () => rows()[0].textContent;
  const cells = (index = 0) => [...rows()[index].querySelectorAll("td")];
  const dialog = () => document.querySelector("dialog");
  const platformSelect = () =>
    dialog().querySelector('select[name="platform"]');
  const orderInput = () =>
    dialog().querySelector('input[name="platform_order_no"]');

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
  assert.equal(dialog().open, true);
  const legacySummary = document.querySelector(".summary").textContent;
  assert.match(legacySummary, /平台标识\s*—/);
  assert.match(legacySummary, /平台订单号\s*—/);
  await click("取消");
  assert.equal(dialog().open, false);
  assert.equal(confirmCalls, 0);

  // 原地打开弹窗，地址与背景列表保持不变；平台初始未选且仅三个选项。
  const beforeUrl = window.location.href;
  await click("新增订单");
  let d = dialog();
  assert.equal(document.querySelectorAll("dialog").length, 1);
  assert.equal(d.open, true);
  assert.equal(window.location.href, beforeUrl);
  assert.equal(rows().length, 7);
  assert.ok(document.querySelector("main table"), "背景列表应保留");
  assert.equal(document.querySelectorAll("dialog table").length, 0);
  assert.equal(platformSelect().tagName, "SELECT");
  assert.equal(platformSelect().multiple, false);
  assert.deepEqual(
    [...platformSelect().options].map((o) => o.value),
    ["飞猪", "携程", "私域"],
  );
  assert.deepEqual(
    [...platformSelect().options].map((o) => o.textContent),
    ["飞猪", "携程", "私域"],
  );
  assert.equal(platformSelect().value, "");
  assert.equal(platformSelect().selectedIndex, -1);
  assert.equal(orderInput(), null);
  assert.match(platformSelect().closest("label").textContent, /平台标识/);
  assert.ok(d.querySelector(".content"));
  assert.ok(
    [...d.querySelectorAll("button")].some((b) => b.textContent === "提交订单"),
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

  // 候选外平台（含篡改下拉选项）界面同样拒绝。
  fill(base);
  const forged = document.createElement("option");
  forged.value = "平台甲";
  forged.textContent = "平台甲";
  platformSelect().appendChild(forged);
  fill({ platform: "平台甲" });
  assert.equal(platformSelect().value, "平台甲");
  assert.equal(orderInput(), null);
  const requestsBeforeForged = requests;
  await click("提交订单");
  d = dialog();
  assert.equal(
    d.querySelector(".content [role=alert]")?.textContent,
    "请选择平台",
  );
  assert.equal(d.open, true);
  assert.equal(rows().length, 7);
  assert.equal(requests, requestsBeforeForged);
  assert.equal(d.querySelector('[name="customer"]').value, "测试甲");
  forged.remove();
  fill({ platform: "" });
  assert.equal(platformSelect().value, "");
  assert.equal(platformSelect().selectedIndex, -1);
  assert.equal(orderInput(), null);

  // 平台优先校验：未选平台提示“请选择平台”且零请求零新增。
  const requestsBeforeInvalid = requests;
  await click("提交订单");
  d = dialog();
  assert.equal(
    d.querySelector(".content [role=alert]")?.textContent,
    "请选择平台",
  );
  assert.equal(d.open, true);
  assert.equal(rows().length, 7);
  assert.equal(requests, requestsBeforeInvalid);
  assert.equal(platformSelect().value, "");
  assert.equal(platformSelect().selectedIndex, -1);
  assert.equal(d.querySelector('[name="customer"]').value, "测试甲");

  // 飞猪、携程分别校验缺失、空串、全空格，失败保留输入且不请求。
  for (const [label, platform, value] of [
    ["飞猪空号", "飞猪", ""],
    ["飞猪全空格", "飞猪", "   "],
    ["携程空号", "携程", ""],
    ["携程全空格", "携程", "   "],
  ]) {
    fill({ platform });
    assert.equal(platformSelect().value, platform, label);
    assert.ok(orderInput(), label + " 应显示单号文本输入");
    assert.equal(orderInput().type, "text");
    assert.equal(
      orderInput().closest("label").textContent.includes("平台订单号"),
      true,
    );
    if (!value) assert.equal(orderInput().value, "", label);
    fill({ platform_order_no: value });
    const requestsBefore = requests;
    await click("提交订单");
    d = dialog();
    assert.equal(
      d.querySelector(".content [role=alert]")?.textContent,
      "请填写平台订单号",
      label,
    );
    assert.equal(d.open, true, label);
    assert.equal(rows().length, 7, label);
    assert.equal(requests, requestsBefore, label + " 校验失败不应请求");
    assert.equal(
      d.querySelector('[name="platform_order_no"]').value,
      value,
      label + " 应保留单号草稿",
    );
    assert.equal(d.querySelector('[name="customer"]').value, "测试甲");
  }

  // 平台实际切换立即清空单号控件，其他输入保留，不恢复旧号。
  fill({ platform: "飞猪" });
  fill({ platform_order_no: "0012" });
  assert.equal(orderInput().value, "0012");
  fill({ platform: "携程" });
  assert.equal(orderInput().value, "");
  assert.equal(platformSelect().value, "携程");
  assert.equal(dialog().querySelector('[name="customer"]').value, "测试甲");
  assert.equal(dialog().querySelector('[name="destination"]').value, "墨尔本");
  assert.equal(dialog().querySelector('[name="needs"]').value, "带行李");
  const requestsBeforeEmpty = requests;
  await click("提交订单");
  assert.equal(requests, requestsBeforeEmpty, "切换后空号提交应零请求");
  assert.equal(
    dialog().querySelector(".content [role=alert]")?.textContent,
    "请填写平台订单号",
  );
  assert.equal(rows().length, 7);
  fill({ platform_order_no: "0099" });
  assert.equal(orderInput().value, "0099");
  fill({ platform: "私域" });
  assert.equal(platformSelect().value, "私域");
  assert.equal(orderInput(), null);
  assert.equal(
    dialog().querySelectorAll('[name="platform_order_no"]').length,
    0,
  );
  assert.match(dialog().textContent, /系统在提交后自动生成/);
  assert.equal(dialog().querySelector('[name="customer"]').value, "测试甲");
  for (const p of ["飞猪", "携程"]) {
    fill({ platform: p });
    assert.ok(orderInput(), p + " 应显示单号文本输入");
    assert.equal(orderInput().type, "text");
    assert.equal(orderInput().value, "", p + " 不得恢复旧号");
  }
  fill({ platform: "私域" });
  assert.equal(orderInput(), null);

  // 任一关闭路径都要确认；取消放弃保持弹窗打开并保留输入与平台草稿。
  fill({ platform: "携程" });
  fill({ platform_order_no: "  0012  " });
  const assertDraftKept = () => {
    const open = dialog();
    assert.equal(open.open, true);
    for (const [name, value] of [
      ["customer", "测试甲"],
      ["phone", "+61 400 000 000"],
      ["destination", "墨尔本"],
      ["departure", "2027-06-01"],
      ["days", "1"],
      ["travelers", "2"],
      ["budget", "8000"],
      ["needs", "带行李"],
    ])
      assert.equal(
        open.querySelector(`[name="${name}"]`).value,
        value,
        name + " 应保留",
      );
    assert.equal(open.querySelector('select[name="platform"]').value, "携程");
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
    dialog().dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  });
  assert.equal(confirmCalls, 3);
  assertDraftKept();

  confirmResult = true;
  await click("取消");
  assert.equal(confirmCalls, 4);
  assert.equal(dialog().open, false);
  assert.equal(rows().length, 7);
  assert.equal(orderPosts.length, 0);

  // 重新打开时恢复初始未选平台、无单号入口，合法提交飞猪 0012。
  await click("新增订单");
  d = dialog();
  assert.equal(platformSelect().value, "");
  assert.equal(platformSelect().selectedIndex, -1);
  assert.equal(orderInput(), null);
  assert.equal(d.querySelector('[name="customer"]').value, "");
  fill({ ...base, platform: "飞猪", platform_order_no: "  0012  " });
  const confirmsBeforeSubmit = confirmCalls;
  await click("提交订单");
  assert.equal(confirmCalls, confirmsBeforeSubmit, "成功提交不应触发放弃确认");
  assert.equal(orderPosts.length, 1);
  assert.equal(orderPosts[0].platform, "飞猪");
  assert.equal(orderPosts[0].platform_order_no, "0012");
  assert.equal(dialog().open, false);
  assert.equal(rows().length, 8);
  const status = document.querySelector('[role="status"]');
  assert.ok(status);
  assert.match(status.textContent, /XZ00008/);
  let first = cells();
  assert.match(first[0].textContent, /墨尔本/);
  assert.match(first[0].textContent, /XZ00008/);
  assert.equal(first[1].textContent, "飞猪");
  assert.equal(first[2].textContent, "0012");
  assert.equal(first[3].textContent, "测试甲");
  assert.match(row(), /待计调/);

  // 计调刷新后同时看到内部编号、平台和平台订单号。
  await click("计调");
  await run(() => document.querySelector('button[aria-label="刷新"]').click());
  first = cells();
  assert.match(first[0].textContent, /XZ00008/);
  assert.equal(first[1].textContent, "飞猪");
  assert.equal(first[2].textContent, "0012");

  await click("比价回填");
  fill({ p1: 6100, p2: 6000, p3: 6400, remark: "含门票" });
  act(() => {
    document.querySelector('[name=selected][value="2"]').click();
  });
  await click("确认回填");
  assert.match(row(), /待销售跟进/);
  assert.equal(cells()[1].textContent, "飞猪");
  assert.equal(cells()[2].textContent, "0012");

  await click("销售");
  await click("跟进客户");
  assert.match(dialog().textContent, /含门票/);
  const summary = document.querySelector(".summary").textContent;
  assert.match(summary, /平台标识\s*飞猪/);
  assert.match(summary, /平台订单号\s*0012/);
  fill({ feedback: "已确认" });
  await click("完成跟进");
  assert.match(row(), /已完成/);
  first = cells();
  assert.match(first[0].textContent, /XZ00008/);
  assert.equal(first[1].textContent, "飞猪");
  assert.equal(first[2].textContent, "0012");

  // 携程同样保留前导零 0012。
  await click("新增订单");
  fill({ ...base, platform: "携程", platform_order_no: "  0012  " });
  await click("提交订单");
  assert.equal(rows().length, 9);
  first = cells();
  assert.match(first[0].textContent, /XZ00009/);
  assert.equal(first[1].textContent, "携程");
  assert.equal(first[2].textContent, "0012");
  assert.equal(orderPosts.at(-1).platform, "携程");
  assert.equal(orderPosts.at(-1).platform_order_no, "0012");

  // 携程切至私域：无单号入口、JSON 省略键；生成失败保留输入，重试成功后展示双编号。
  await click("新增订单");
  fill({ ...base, platform: "携程", platform_order_no: "0099" });
  fill({ platform: "私域" });
  d = dialog();
  assert.equal(d.querySelector('select[name="platform"]').value, "私域");
  assert.equal(orderInput(), null);
  const postsBeforePrivate = orderPosts.length;
  const originalGenerate = privateOrderNo.generate;
  privateOrderNo.generate = () => {
    throw new Error("模拟生成失败");
  };
  try {
    const requestsBeforeFail = requests;
    await click("提交订单");
    assert.equal(requests, requestsBeforeFail + 1);
    assert.equal(rows().length, 9);
    d = dialog();
    assert.equal(d.open, true, "生成失败应保留弹窗与输入");
    assert.equal(
      d.querySelector(".content [role=alert]")?.textContent,
      "私域平台订单号生成失败",
    );
    assert.equal(d.querySelector('[name="customer"]').value, "测试甲");
    assert.equal(d.querySelector('select[name="platform"]').value, "私域");
    assert.equal(orderInput(), null);
    assert.equal(orderPosts.length, postsBeforePrivate + 1);
    assert.equal(orderPosts.at(-1).platform, "私域");
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        orderPosts.at(-1),
        "platform_order_no",
      ),
      false,
    );
    assert.equal(
      JSON.stringify(orderPosts.at(-1)).includes("platform_order_no"),
      false,
    );
  } finally {
    privateOrderNo.generate = originalGenerate;
  }

  const confirmsBeforePrivate = confirmCalls;
  await click("提交订单");
  assert.equal(confirmCalls, confirmsBeforePrivate);
  assert.equal(rows().length, 10);
  assert.equal(orderPosts.length, postsBeforePrivate + 2);
  const privateBody = orderPosts.at(-1);
  assert.equal(privateBody.platform, "私域");
  assert.equal(
    Object.prototype.hasOwnProperty.call(privateBody, "platform_order_no"),
    false,
  );
  assert.equal(
    JSON.stringify(privateBody).includes("platform_order_no"),
    false,
  );
  assert.equal(dialog().open, false);
  const privateStatus = document.querySelector('[role="status"]');
  assert.ok(privateStatus);
  assert.match(privateStatus.textContent, /订单 XZ00010/);
  const privateMatch = privateStatus.textContent.match(/SY-[0-9a-f-]+/);
  assert.ok(privateMatch, "成功后应展示系统生成的私域单号");
  const privateNo = privateMatch[0];
  assert.equal(privateNo.length, 39);
  assert.match(privateNo, privatePattern);
  assert.notEqual(privateNo, "XZ00010");
  first = cells();
  assert.match(first[0].textContent, /XZ00010/);
  assert.equal(first[0].textContent.includes(privateNo), false);
  assert.equal(first[1].textContent, "私域");
  assert.equal(first[2].textContent, privateNo);

  // 计调刷新核对三条成功单的内部编号、平台与平台单号。
  await click("计调");
  await run(() => document.querySelector('button[aria-label="刷新"]').click());
  const privateRow = rows()[0];
  const privateCells = [...privateRow.querySelectorAll("td")];
  assert.match(privateCells[0].textContent, /XZ00010/);
  assert.equal(privateCells[1].textContent, "私域");
  assert.equal(privateCells[2].textContent, privateNo);
  const findRowCells = (codeText) => {
    const found = rows().find((item) => item.textContent.includes(codeText));
    assert.ok(found, "找不到订单 " + codeText);
    return [...found.querySelectorAll("td")];
  };
  const ctripCells = findRowCells("XZ00009");
  assert.equal(ctripCells[1].textContent, "携程");
  assert.equal(ctripCells[2].textContent, "0012");
  const feizhuCells = findRowCells("XZ00008");
  assert.equal(feizhuCells[1].textContent, "飞猪");
  assert.equal(feizhuCells[2].textContent, "0012");

  // 私域详情分开展示系统单号与内部编号。
  await click("销售");
  const privateDetailButton = rows()
    .find((item) => item.textContent.includes("XZ00010"))
    .querySelector("button");
  assert.equal(privateDetailButton.textContent, "查看详情");
  await run(() => privateDetailButton.click());
  d = dialog();
  assert.equal(d.open, true);
  assert.match(d.querySelector("h2").textContent, /查看详情\s*·\s*XZ00010/);
  const privateSummary = d.querySelector(".summary").textContent;
  assert.match(privateSummary, /平台标识\s*私域/);
  assert.ok(privateSummary.includes("平台订单号　" + privateNo));
  assert.equal(d.querySelector("h2").textContent.includes(privateNo), false);
  const confirmsBeforeDetailClose = confirmCalls;
  await click("关闭");
  assert.equal(confirmCalls, confirmsBeforeDetailClose);
  assert.equal(dialog().open, false);
});
