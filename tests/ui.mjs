import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { JSDOM } from "jsdom";
import { createElement, act } from "react";

import { pool, privateNoGenerator, orderClock } from "../lib/api.ts";
import * as orders from "../app/api/orders/route.ts";
import * as suppliers from "../app/api/suppliers/route.ts";
import { POST } from "../app/api/orders/[id]/[action]/route.ts";
import Home from "../app/page.tsx";
import { beijingDate } from "../lib/order-validation.ts";

function tomorrowBeijing(now = new Date()) {
  const date = new Date(beijingDate(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
function usePageClock(t, initial) {
  const RealDate = globalThis.Date;
  let current = initial;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(current);
      else super(...args);
    }
    static now() {
      return new RealDate(current).getTime();
    }
  }
  globalThis.Date = FakeDate;
  t.after(() => {
    globalThis.Date = RealDate;
  });
  return {
    set(value) {
      current = value;
    },
  };
}
function useServerClock(t, initial) {
  const original = orderClock.now;
  orderClock.now = () => new Date(initial);
  t.after(() => {
    orderClock.now = original;
  });
  return {
    set(value) {
      orderClock.now = () => new Date(value);
    },
  };
}

const sample = {
  customer: "测试甲",
  phone: "+61 400 000 000",
  destination: "墨尔本",
  get departure() {
    return tomorrowBeijing();
  },
  days: 1,
  travelers: 2,
  budget: 8000,
  needs: "备注带行李",
};
const privateNoRe =
  /^SY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function harness(t, { seed = true } = {}) {
  const db = new Worker(new URL("./database.js", import.meta.url), {
    workerData: { seed },
  });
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
  const requests = [];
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
      requests.push(String(args[0]));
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
  const clickSelector = (selector) =>
    run(() => {
      const button = document.querySelector(selector);
      assert.ok(button && !button.disabled, selector);
      button.click();
    });
  const fill = (data) => {
    for (const [name, value] of Object.entries(data))
      document.querySelector('[name="' + name + '"]').value = value;
  };
  const choosePlatform = (value) =>
    run(() => {
      const select = document.querySelector('select[name="platform"]');
      assert.ok(select, "平台下拉应存在");
      select.value = value;
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  const typeOrderNo = (value) =>
    run(() => {
      const input = document.querySelector('[name="platform_order_no"]');
      assert.ok(input, "平台订单号输入框应存在");
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const alertText = () =>
    document.querySelector('[role="alert"]')?.textContent ?? "";
  const dialogText = () => document.querySelector("dialog").textContent;
  const dialogOpen = () => document.querySelector("dialog").open;
  const rows = () => [...document.querySelectorAll("tbody tr")];
  const cells = (index = 0) =>
    [...rows()[index].querySelectorAll("td")].map((td) => td.textContent);
  const list = async () => {
    const res = await dispatch("/api/orders", { cache: "no-store" });
    return (await res.json()).data;
  };
  await run(() => root.render(createElement(Home)));
  return {
    window,
    document,
    run,
    click,
    clickSelector,
    fill,
    choosePlatform,
    typeOrderNo,
    alertText,
    dialogText,
    dialogOpen,
    rows,
    cells,
    list,
    requests,
  };
}

test("工作台表单联调：弹窗保背景、提交显示内部编号、计调与销售完整流转", async (t) => {
  const h = await harness(t);
  const { document, cells, rows, dialogText, dialogOpen, run, click } = h;
  await click("新增订单");
  assert.equal(h.window.location.href, "http://localhost/");
  assert.equal(dialogOpen(), true);
  assert.ok(document.querySelector("main"), "列表应保留在背景");
  const select = document.querySelector('select[name="platform"]');
  assert.deepEqual(
    [...select.options].map((o) => [o.value, o.textContent]),
    [
      ["飞猪", "飞猪"],
      ["携程", "携程"],
      ["私域", "私域"],
    ],
  );
  assert.equal(select.value, "");
  assert.equal(cells(1)[1], "—");
  assert.equal(cells(1)[2], "—");

  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({
    ...sample,
    customer: "测试客户",
    phone: "13900000000",
    destination: "南京",
    days: 3,
    travelers: 2,
    budget: 8000,
    needs: "",
  });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.equal(await h.list().then((x) => x.length), 8);
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /内部编号 XZ00008/,
  );
  assert.deepEqual(cells(0).slice(0, 4), [
    "南京XZ00008",
    "飞猪",
    "0012",
    "测试客户",
  ]);
  assert.match(cells(0)[7], /待计调/);
  assert.equal(cells(1)[1], "—");
  assert.equal(cells(1)[2], "—");

  await click("计调");
  await click("比价回填");
  assert.match(dialogText(), /平台 飞猪/);
  assert.match(dialogText(), /平台订单号 0012/);
  assert.match(dialogText(), /内部编号 XZ00008/);
  h.fill({ p1: 6100, p2: 6000, p3: 6400, remark: "含门票" });
  await run(() => {
    document.querySelector('[name=selected][value="2"]').click();
  });
  await click("确认回填");
  assert.match(cells(0)[7], /待销售跟进/);
  assert.deepEqual(cells(0).slice(1, 3), ["飞猪", "0012"]);
  await click("销售");
  await click("跟进客户");
  assert.match(dialogText(), /含门票/);
  assert.match(dialogText(), /平台 飞猪/);
  assert.match(dialogText(), /平台订单号 0012/);
  h.fill({ feedback: "已确认" });
  await click("完成跟进");
  assert.match(cells(0)[7], /已完成/);
  assert.deepEqual(cells(0).slice(1, 3), ["飞猪", "0012"]);
  assert.equal(rows().length, 8);
});

test("平台切换清号、私域无输入通道、关闭保护与取消保留输入", async (t) => {
  const h = await harness(t);
  const {
    document,
    window,
    dialogOpen,
    dialogText,
    click,
    clickSelector,
    run,
  } = h;
  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({ ...sample, customer: "切换测试" });
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "0012",
  );
  await h.choosePlatform("携程");
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "",
    "切换平台应清空旧平台单号",
  );
  await h.typeOrderNo("0099");
  await h.choosePlatform("私域");
  assert.equal(
    document.querySelector('[name="platform_order_no"]'),
    null,
    "私域不应提供平台单号输入或粘贴通道",
  );
  assert.match(dialogText(), /私域平台订单号由系统生成/);
  await h.choosePlatform("飞猪");
  assert.equal(document.querySelector('[name="platform_order_no"]').value, "");
  await h.typeOrderNo("0088");
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "0088",
  );

  await click("取消");
  assert.equal(dialogOpen(), true);
  assert.match(dialogText(), /有未提交修改/);
  assert.equal(document.querySelector('[name="customer"]').value, "切换测试");
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "0088",
  );
  await click("继续编辑");
  assert.doesNotMatch(dialogText(), /有未提交修改/);
  assert.equal(dialogOpen(), true);
  assert.equal(document.querySelector('[name="customer"]').value, "切换测试");

  await run(() => {
    const dialog = document.querySelector("dialog");
    dialog.dispatchEvent(
      new window.Event("cancel", { bubbles: false, cancelable: true }),
    );
  });
  assert.equal(dialogOpen(), true);
  assert.match(dialogText(), /有未提交修改/);
  await click("继续编辑");
  await clickSelector('[aria-label="关闭"]');
  assert.match(dialogText(), /有未提交修改/);
  assert.equal(dialogOpen(), true);
  await click("放弃并关闭");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 7);

  await click("新增订单");
  assert.equal(document.querySelector('select[name="platform"]').value, "");
  assert.equal(document.querySelector('[name="platform_order_no"]').value, "");
  await click("取消");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 7);
});

test("界面校验、两平台 0012 保留前导零、私域生成与失败回滚", async (t) => {
  const h = await harness(t);
  const { document, dialogOpen, dialogText, click } = h;
  const originalCreate = privateNoGenerator.create;
  t.after(() => {
    privateNoGenerator.create = originalCreate;
  });

  await click("新增订单");
  h.fill(sample);
  await click("提交订单");
  assert.equal(h.alertText(), "请选择平台");
  assert.equal(dialogOpen(), true);
  assert.equal((await h.list()).length, 7);

  await h.choosePlatform("飞猪");
  await click("提交订单");
  assert.equal(h.alertText(), "请填写平台订单号");
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  await h.typeOrderNo("   ");
  await click("提交订单");
  assert.equal(h.alertText(), "请填写平台订单号");
  assert.equal((await h.list()).length, 7);

  await h.typeOrderNo("0012");
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.deepEqual(h.cells(0).slice(1, 3), ["飞猪", "0012"]);
  assert.match(h.cells(0)[7], /待计调/);

  await click("新增订单");
  await h.choosePlatform("携程");
  await h.typeOrderNo("0012");
  h.fill(sample);
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.deepEqual(h.cells(0).slice(1, 3), ["携程", "0012"]);
  const saved = await h.list();
  assert.equal(saved.length, 9);
  assert.deepEqual(
    saved.slice(0, 2).map((order) => [order.platform, order.platform_order_no]),
    [
      ["携程", "0012"],
      ["飞猪", "0012"],
    ],
  );

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("  00aB-12  ");
  h.fill(sample);
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.deepEqual(h.cells(0).slice(1, 3), ["飞猪", "00aB-12"]);

  await click("新增订单");
  await h.choosePlatform("私域");
  h.fill(sample);
  privateNoGenerator.create = () => {
    throw Error("注入异常");
  };
  await click("提交订单");
  assert.equal(h.alertText(), "私域平台订单号生成失败");
  assert.equal(dialogOpen(), true);
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal((await h.list()).length, 10);
  privateNoGenerator.create = originalCreate;
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.equal(h.cells(0)[1], "私域");
  assert.match(h.cells(0)[2], privateNoRe);
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /XZ00011/,
  );
  const afterPrivate = await h.list();
  assert.equal(afterPrivate.length, 11);
  assert.equal(afterPrivate[0].platform, "私域");
  assert.match(afterPrivate[0].platform_order_no, privateNoRe);
  assert.equal(afterPrivate[0].platform_order_no, h.cells(0)[2]);
  assert.equal(h.cells(10)[1], "—");
  assert.equal(h.cells(10)[2], "—");
  assert.match(document.body.textContent, /订单管理/);
});

test("未选平台仅输入平台订单号不得自动选中平台或建单", async (t) => {
  const h = await harness(t, { seed: false });
  const { document, dialogOpen, click } = h;
  const select = () => document.querySelector('select[name="platform"]');
  await click("新增订单");
  assert.equal(select().value, "");
  assert.equal(select().selectedIndex, -1);

  await h.typeOrderNo("0012");
  assert.equal(select().value, "", "输入平台订单号后平台下拉仍应保持未选");
  assert.equal(select().selectedIndex, -1);

  h.fill(sample);
  await click("提交订单");
  assert.equal(h.alertText(), "请选择平台");
  assert.equal(dialogOpen(), true);
  assert.equal(select().value, "");
  assert.equal(select().selectedIndex, -1);
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "0012",
  );
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal((await h.list()).length, 0);

  await click("提交订单");
  assert.equal(h.alertText(), "请选择平台");
  assert.equal(dialogOpen(), true);
  assert.equal((await h.list()).length, 0);

  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 1);
  assert.deepEqual(h.cells(0).slice(0, 3), ["墨尔本XZ00001", "飞猪", "0012"]);
});

test("独立空库：销售录单后计调刷新分列显示平台号与独立内部编号", async (t) => {
  const h = await harness(t, { seed: false });
  const {
    document,
    dialogOpen,
    dialogText,
    click,
    clickSelector,
    rows,
    cells,
  } = h;
  assert.equal((await h.list()).length, 0);
  assert.equal(rows().length, 0);

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({ ...sample, destination: "墨尔本" });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /内部编号 XZ00001/,
  );
  assert.equal(rows().length, 1);
  assert.deepEqual(cells(0).slice(0, 3), ["墨尔本XZ00001", "飞猪", "0012"]);

  await click("计调");
  await clickSelector('[aria-label="刷新"]');
  assert.equal(rows().length, 1);
  assert.deepEqual(cells(0).slice(0, 3), ["墨尔本XZ00001", "飞猪", "0012"]);
  await click("比价回填");
  assert.match(dialogText(), /平台 飞猪/);
  assert.match(dialogText(), /平台订单号 0012/);
  assert.match(dialogText(), /内部编号 XZ00001/);
  await click("取消");
  assert.equal(dialogOpen(), false);

  await click("销售");
  await click("新增订单");
  await h.choosePlatform("私域");
  h.fill({ ...sample, customer: "测试乙" });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /内部编号 XZ00002/,
  );
  const privateNo = cells(0)[2];
  assert.match(privateNo, privateNoRe);
  assert.deepEqual(cells(0).slice(0, 2), ["墨尔本XZ00002", "私域"]);
  assert.equal(rows().length, 2);

  await click("计调");
  await clickSelector('[aria-label="刷新"]');
  assert.equal(rows().length, 2);
  assert.deepEqual(cells(0).slice(0, 3), ["墨尔本XZ00002", "私域", privateNo]);
  assert.deepEqual(cells(1).slice(0, 3), ["墨尔本XZ00001", "飞猪", "0012"]);
  await click("比价回填");
  assert.match(dialogText(), /平台 私域/);
  assert.match(dialogText(), new RegExp("平台订单号 " + privateNo));
  assert.match(dialogText(), /内部编号 XZ00002/);
  const saved = await h.list();
  assert.equal(saved.length, 2);
  assert.deepEqual(
    saved.map((order) => [order.id, order.platform, order.platform_order_no]),
    [
      [2, "私域", privateNo],
      [1, "飞猪", "0012"],
    ],
  );
});

test("关闭保护覆盖取消、关闭按钮、Esc、遮罩与确认放弃全部路径", async (t) => {
  const h = await harness(t);
  const {
    document,
    window,
    dialogOpen,
    dialogText,
    click,
    clickSelector,
    run,
  } = h;
  const dirtyState = () => {
    assert.equal(dialogOpen(), true);
    assert.match(dialogText(), /有未提交修改/);
    assert.equal(
      document.querySelector('select[name="platform"]').value,
      "飞猪",
    );
    assert.equal(
      document.querySelector('[name="platform_order_no"]').value,
      "0077",
    );
    assert.equal(document.querySelector('[name="customer"]').value, "关闭测试");
  };
  const preservedState = () => {
    assert.equal(dialogOpen(), true);
    assert.doesNotMatch(dialogText(), /有未提交修改/);
    assert.equal(
      document.querySelector('select[name="platform"]').value,
      "飞猪",
    );
    assert.equal(
      document.querySelector('[name="platform_order_no"]').value,
      "0077",
    );
    assert.equal(document.querySelector('[name="customer"]').value, "关闭测试");
  };
  const esc = () =>
    run(() => {
      document
        .querySelector("dialog")
        .dispatchEvent(
          new window.Event("cancel", { bubbles: false, cancelable: true }),
        );
    });
  const backdrop = () =>
    run(() => {
      document
        .querySelector("dialog")
        .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
  const nativeEsc = () =>
    run(() => {
      const dialog = document.querySelector("dialog");
      dialog.dispatchEvent(
        new window.Event("cancel", { bubbles: false, cancelable: false }),
      );
      dialog.open = false;
      dialog.dispatchEvent(new window.Event("close"));
    });

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0077");
  h.fill({ ...sample, customer: "关闭测试" });

  await click("取消");
  dirtyState();
  await click("继续编辑");
  preservedState();

  await clickSelector('[aria-label="关闭"]');
  dirtyState();
  await click("继续编辑");
  preservedState();

  await esc();
  dirtyState();
  await click("继续编辑");
  preservedState();

  await nativeEsc();
  dirtyState();
  await click("继续编辑");
  preservedState();

  await backdrop();
  dirtyState();
  await click("继续编辑");
  preservedState();

  await click("取消");
  dirtyState();
  await clickSelector('[aria-label="关闭"]');
  preservedState();
  await backdrop();
  dirtyState();
  await click("放弃并关闭");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 7);

  for (const trigger of [
    () => click("取消"),
    () => clickSelector('[aria-label="关闭"]'),
    esc,
    backdrop,
  ]) {
    await click("新增订单");
    assert.equal(dialogOpen(), true);
    await trigger();
    assert.equal(dialogOpen(), false);
    assert.equal((await h.list()).length, 7);
  }

  await click("新增订单");
  const cleanNativeEsc = () =>
    run(() => {
      const dialog = document.querySelector("dialog");
      dialog.dispatchEvent(
        new window.Event("cancel", { bubbles: false, cancelable: false }),
      );
      dialog.open = false;
      dialog.dispatchEvent(new window.Event("close"));
    });
  await cleanNativeEsc();
  assert.equal(dialogOpen(), false);
  await click("新增订单");
  assert.equal(dialogOpen(), true);
  await click("取消");
  assert.equal(dialogOpen(), false);

  await click("新增订单");
  await h.choosePlatform("携程");
  await click("取消");
  assert.equal(dialogOpen(), true);
  assert.match(dialogText(), /有未提交修改/);
  assert.equal(document.querySelector('select[name="platform"]').value, "携程");
  await click("继续编辑");
  await backdrop();
  assert.match(dialogText(), /有未提交修改/);
  await click("放弃并关闭");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 7);
});

test("客户端日期与电话校验：字段旁提示、聚焦、不发请求且保留输入", async (t) => {
  const h = await harness(t, { seed: false });
  const { document, dialogOpen, click } = h;
  usePageClock(t, "2026-12-17T12:00:00Z");
  useServerClock(t, "2026-12-17T12:00:00Z");

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({
    ...sample,
    departure: "2026-12-16",
    phone: "+61 400 000 000",
  });
  const baselineRequests = h.requests.length;
  const focus = () => document.activeElement?.getAttribute("name");
  const fieldError = (field) =>
    document.querySelector("#" + field + "-error")?.textContent ?? "";

  await click("提交订单");
  assert.equal(fieldError("departure"), "出发日期最早为北京时间明天");
  assert.equal(focus(), "departure");
  assert.equal(dialogOpen(), true);
  assert.equal(
    document.querySelector('[name="departure"]').value,
    "2026-12-16",
  );
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal(h.requests.length, baselineRequests);
  assert.equal((await h.list()).length, 0);

  h.fill({ departure: "2026-12-17" });
  await click("提交订单");
  assert.equal(fieldError("departure"), "出发日期最早为北京时间明天");
  assert.equal(focus(), "departure");
  assert.equal(dialogOpen(), true);
  assert.equal(h.requests.length, baselineRequests);
  assert.equal((await h.list()).length, 0);

  h.fill({ departure: "2026-02-29" });
  await click("提交订单");
  assert.equal(fieldError("departure"), "出发日期无效");
  assert.equal(focus(), "departure");
  assert.equal(dialogOpen(), true);
  assert.equal(h.requests.length, baselineRequests);
  assert.equal((await h.list()).length, 0);

  h.fill({ departure: "2026-12-18", phone: "123456" });
  await click("提交订单");
  assert.equal(fieldError("phone"), "联系电话格式错误");
  assert.equal(focus(), "phone");
  assert.equal(dialogOpen(), true);
  assert.equal(document.querySelector('[name="phone"]').value, "123456");
  assert.equal(h.requests.length, baselineRequests);
  assert.equal((await h.list()).length, 0);

  for (const phone of ["abc", "+61", "400 000 000"]) {
    h.fill({ phone });
    await click("提交订单");
    assert.equal(fieldError("phone"), "联系电话格式错误");
    assert.equal(focus(), "phone");
    assert.equal(dialogOpen(), true);
    assert.equal(document.querySelector('[name="phone"]').value, phone);
    assert.equal(h.requests.length, baselineRequests);
  }
  assert.equal((await h.list()).length, 0);

  h.fill({ phone: "139 0000 0000" });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  const created = await h.list();
  assert.equal(created.length, 1);
  assert.equal(created[0].phone, "139 0000 0000");
  assert.equal(created[0].departure, "2026-12-18");
  assert.equal(h.requests.length, baselineRequests + 1);
});

test("跨午夜：页面与接口按北京时间重验 18 日并在服务端跨日拒绝时定位字段", async (t) => {
  const h = await harness(t, { seed: false });
  const { document, dialogOpen, click } = h;
  const pageClock = usePageClock(t, "2026-12-17T15:59:59Z");
  const serverClock = useServerClock(t, "2026-12-17T15:59:59Z");
  const fieldError = (field) =>
    document.querySelector("#" + field + "-error")?.textContent ?? "";
  const focus = () => document.activeElement?.getAttribute("name");

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({
    ...sample,
    departure: "2026-12-18",
    phone: "+61 400 000 000",
  });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 1);

  pageClock.set("2026-12-17T16:00:00Z");
  serverClock.set("2026-12-17T16:00:00Z");
  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({
    ...sample,
    departure: "2026-12-18",
    phone: "+61 400 000 000",
  });
  const beforeClientReject = h.requests.length;
  await click("提交订单");
  assert.equal(fieldError("departure"), "出发日期最早为北京时间明天");
  assert.equal(focus(), "departure");
  assert.equal(dialogOpen(), true);
  assert.equal(
    document.querySelector('[name="departure"]').value,
    "2026-12-18",
  );
  assert.equal(h.requests.length, beforeClientReject);
  assert.equal((await h.list()).length, 1);

  pageClock.set("2026-12-17T15:59:59Z");
  serverClock.set("2026-12-17T16:00:00Z");
  await click("提交订单");
  assert.equal(fieldError("departure"), "出发日期最早为北京时间明天");
  assert.equal(focus(), "departure");
  assert.equal(dialogOpen(), true);
  assert.equal(
    document.querySelector('[name="departure"]').value,
    "2026-12-18",
  );
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal(h.requests.length, beforeClientReject + 1);
  assert.equal((await h.list()).length, 1);

  pageClock.set("2026-12-17T16:00:00Z");
  h.fill({ departure: "2026-12-19" });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 2);
});

test("供应商表单保留原电话规则", async (t) => {
  const h = await harness(t);
  const { document, dialogOpen, click } = h;
  await click("计调");
  await click("供应商库");
  await click("新增供应商");
  h.fill({
    name: "测试供应商",
    region: "全国",
    contact: "王",
    phone: "abc",
    notes: "",
  });
  await click("保存资料");
  assert.equal(dialogOpen(), true);
  assert.equal(h.alertText(), "联系电话格式错误");
  assert.equal(document.querySelector('[name="phone"]').value, "abc");
  h.fill({ phone: "123456" });
  await click("保存资料");
  assert.equal(dialogOpen(), false);
  assert.deepEqual(h.cells(0).slice(0, 4), [
    "测试供应商",
    "全国",
    "王",
    "123456",
  ]);
});

test("noValidate 下其余必填项由服务端拒绝零写入，合法输入仍可提交", async (t) => {
  usePageClock(t, "2026-12-17T12:00:00Z");
  useServerClock(t, "2026-12-17T12:00:00Z");
  const h = await harness(t, { seed: false });
  const { document, dialogOpen, click } = h;
  const dialogAlert = () =>
    document.querySelector('dialog [role="alert"]')?.textContent ?? "";

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({ departure: "2026-12-18", phone: "+61 400 000 000" });
  const baseline = h.requests.length;

  await click("提交订单");
  assert.equal(dialogOpen(), true);
  assert.equal(dialogAlert(), "请检查必填项及字段长度");
  assert.equal(h.requests.length, baseline + 1);
  assert.equal((await h.list()).length, 0);
  assert.equal(document.querySelector('select[name="platform"]').value, "飞猪");
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "0012",
  );
  assert.equal(
    document.querySelector('[name="departure"]').value,
    "2026-12-18",
  );
  assert.equal(
    document.querySelector('[name="phone"]').value,
    "+61 400 000 000",
  );

  h.fill({ customer: "测试甲", destination: "墨尔本", days: 1, travelers: 2 });
  await click("提交订单");
  assert.equal(dialogOpen(), true);
  assert.equal(dialogAlert(), "请输入 1 至 2147483647 的整数");
  assert.equal(h.requests.length, baseline + 2);
  assert.equal((await h.list()).length, 0);
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal(document.querySelector('[name="destination"]').value, "墨尔本");
  assert.equal(document.querySelector('[name="budget"]').value, "");

  h.fill({ budget: 8000 });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  assert.equal(h.requests.length, baseline + 3);
  const created = await h.list();
  assert.equal(created.length, 1);
  assert.equal(created[0].departure, "2026-12-18");
  assert.equal(created[0].phone, "+61 400 000 000");
  assert.deepEqual(h.cells(0).slice(0, 4), [
    "墨尔本XZ00001",
    "飞猪",
    "0012",
    "测试甲",
  ]);
});

test("noValidate 下空日期与空电话仍走字段提示，原有关闭保护保留", async (t) => {
  usePageClock(t, "2026-12-17T12:00:00Z");
  useServerClock(t, "2026-12-17T12:00:00Z");
  const h = await harness(t, { seed: false });
  const { document, dialogOpen, dialogText, click } = h;
  const fieldError = (field) =>
    document.querySelector("#" + field + "-error")?.textContent ?? "";
  const focus = () => document.activeElement?.getAttribute("name");

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({ customer: "测试甲", phone: "+61 400 000 000" });
  const baseline = h.requests.length;
  await click("提交订单");
  assert.equal(fieldError("departure"), "出发日期无效");
  assert.equal(focus(), "departure");
  assert.equal(dialogOpen(), true);
  assert.equal(h.requests.length, baseline);
  assert.equal((await h.list()).length, 0);

  h.fill({ departure: "2026-12-18", phone: "" });
  await click("提交订单");
  assert.equal(fieldError("phone"), "联系电话格式错误");
  assert.equal(focus(), "phone");
  assert.equal(dialogOpen(), true);
  assert.equal(h.requests.length, baseline);
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal((await h.list()).length, 0);

  await click("取消");
  assert.match(dialogText(), /有未提交修改/);
  assert.equal(dialogOpen(), true);
  await click("继续编辑");
  assert.doesNotMatch(dialogText(), /有未提交修改/);
  assert.equal(document.querySelector('[name="customer"]').value, "测试甲");
  assert.equal(
    document.querySelector('[name="platform_order_no"]').value,
    "0012",
  );
  await click("取消");
  assert.match(dialogText(), /有未提交修改/);
  await click("放弃并关闭");
  assert.equal(dialogOpen(), false);
  assert.equal((await h.list()).length, 0);
});

test("国际与大陆号码原文回读：界面详情与接口保留原始排版", async (t) => {
  usePageClock(t, "2026-12-17T12:00:00Z");
  useServerClock(t, "2026-12-17T12:00:00Z");
  const h = await harness(t, { seed: false });
  const { document, dialogOpen, dialogText, click } = h;

  await click("新增订单");
  await h.choosePlatform("飞猪");
  await h.typeOrderNo("0012");
  h.fill({ ...sample, phone: "  +61 400-000-000  " });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  let saved = await h.list();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].phone, "+61 400-000-000");
  assert.equal(saved[0].departure, "2026-12-18");
  await click("查看详情");
  assert.match(dialogText(), /平台 飞猪/);
  assert.match(dialogText(), /平台订单号 0012/);
  assert.match(dialogText(), /测试甲　\+61 400-000-000/);
  await click("关闭");

  await click("新增订单");
  await h.choosePlatform("携程");
  await h.typeOrderNo("0020");
  h.fill({ ...sample, customer: "测试乙", phone: "+86 139 0000 0000" });
  await click("提交订单");
  assert.equal(dialogOpen(), false);
  saved = await h.list();
  assert.equal(saved.length, 2);
  assert.equal(saved[0].phone, "+86 139 0000 0000");
  assert.equal(saved[1].phone, "+61 400-000-000");
  assert.equal(dialogOpen(), false);
  await click("查看详情");
  assert.match(dialogText(), /测试乙　\+86 139 0000 0000/);
});
