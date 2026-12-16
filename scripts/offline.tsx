import { createRoot } from "react-dom/client";
import Home from "../app/page";
import type { Supplier, Order, Quote } from "../lib/types";
declare const initial: { orders: Order[]; suppliers: Supplier[] };
const key = "travel-desk-demo-v1";
let state = initial;
const badge = document.querySelector("aside")!;
function storageWarning() {
  badge.textContent = "离线体验 · 浏览器未允许保存，关闭后数据丢失";
}
try {
  state = JSON.parse(localStorage.getItem(key) || "null") || initial;
} catch {
  storageWarning();
}
window.fetch = async (url, options) => {
  const path = String(url).split("/");
  const { orders, suppliers } = state;
  const result = (data: unknown) => Response.json({ data });
  const fail = (error: string) => Response.json({ error }, { status: 400 });
  if (!options?.body) return result(path[2] === "orders" ? orders : suppliers);
  const b = JSON.parse(String(options.body));
  const now = new Date().toISOString();
  let item: Order | Supplier;
  if (
    b.phone &&
    (!/^\+?[\d -]{6,24}$/.test(b.phone) ||
      b.phone.replace(/\D/g, "").length < 6)
  )
    return fail("联系电话格式错误");
  if (path[2] === "suppliers") {
    if (suppliers.some((s) => s.name === b.name.trim()))
      return fail("供应商已存在");
    item = {
      ...b,
      name: b.name.trim(),
      id: suppliers[0].id + 1,
      created_at: now,
    };
    state = { ...state, suppliers: [item as Supplier, ...suppliers] };
  } else if (!path[3]) {
    item = { ...b, id: orders[0].id + 1, status: "pending", created_at: now };
    state = { ...state, orders: [item as Order, ...orders] };
  } else {
    const order = orders.find((o) => o.id === Number(path[3]));
    if (!order) return fail("订单不存在");
    if (path[4] === "assign") {
      if (b.quotes.length < 3) return fail("请至少提供三家报价");
      if (!b.quotes.some((q: Quote) => q.supplierId === b.selected))
        return fail("请选择已报价的供应商");
      item = { ...order, ...b, status: "quoted", quoted_at: now };
    } else {
      if (!b.feedback.trim()) return fail("请填写跟进结果");
      item = { ...order, ...b, status: "done", completed_at: now };
    }
    state = {
      ...state,
      orders: orders.map((o) => (o.id === order.id ? (item as Order) : o)),
    };
  }
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    storageWarning();
  }
  return result(item);
};
createRoot(document.querySelector("#root")!).render(<Home />);
