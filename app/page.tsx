"use client";
import { useState, useEffect, useRef } from "react";
import type { Platform, Role, Order, Supplier } from "../lib/types";
import { Icon, Scene } from "./art";
import {
  beijingDate,
  validateDeparture,
  validatePhone,
} from "../lib/order-validation.ts";
const titles = {
  all: "全部订单",
  pending: "待计调",
  quoted: "待销售跟进",
  done: "已完成",
};
const money = (n: number) => "¥" + n.toLocaleString("zh-CN");
const code = (n: number) => "XZ" + String(n).padStart(5, "0");
const platforms = ["飞猪", "携程", "私域"] as const;
type ApiError = Error & { field?: string; status?: number };
function tomorrowBeijing(now = new Date()) {
  const date = new Date(beijingDate(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
async function api(path: string, role?: Role, data?: object) {
  const res = await fetch(
    "/api/" + path,
    role
      ? {
          method: "POST",
          headers: { "content-type": "application/json", "x-role": role },
          body: JSON.stringify(data),
        }
      : { cache: "no-store" },
  );
  const json = await res.json();
  if (!res.ok) {
    const failure = Error(json.error) as ApiError;
    if (typeof json.field === "string") failure.field = json.field;
    failure.status = res.status;
    throw failure;
  }
  return json.data;
}
function Input({
  label,
  name,
  max = 80,
  number,
  placeholder,
  type = "text",
  min,
  error,
  onChange,
}: {
  label: string;
  name: string;
  max?: number;
  number?: number;
  placeholder?: string;
  type?: string;
  min?: string;
  error?: string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
}) {
  return (
    <label>
      {label}
      <input
        required
        name={name}
        type={number ? "number" : type}
        maxLength={max}
        min={number ? 1 : min}
        max={number}
        placeholder={placeholder || "请输入" + label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? name + "-error" : undefined}
        onChange={onChange}
      />
      {error && (
        <span id={name + "-error"} className="fielderror" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}
function Note({
  label,
  name,
  required = false,
}: {
  label: string;
  name: string;
  required?: boolean;
}) {
  return (
    <label className="wide">
      {label}
      <textarea
        name={name}
        required={required}
        maxLength={500}
        placeholder={required ? "请记录客户沟通结果" : "选填，最多 500 字"}
      />
    </label>
  );
}
export default function Home() {
  const [orders, setOrders] = useState<Order[]>([]),
    [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [role, setRole] = useState<Role>("sales"),
    [directory, setDirectory] = useState(false);
  const [filter, setFilter] = useState<keyof typeof titles>("all"),
    [search, setSearch] = useState("");
  const [modal, setModal] = useState<Order | "new" | "supplier" | null>(null);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [platform, setPlatform] = useState<Platform | "">(""),
    [platformOrderNo, setPlatformOrderNo] = useState(""),
    [askDiscard, setAskDiscard] = useState(false);
  const [fieldError, setFieldError] = useState<{
    field: "departure" | "phone";
    message: string;
  } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const sales = role === "sales";
  const order = typeof modal === "object" ? modal : null;
  const assign = order?.status === "pending" && !sales,
    complete = order?.status === "quoted" && sales;
  const action = (o: Order) =>
    o.status === "pending" && !sales
      ? "比价回填"
      : o.status === "quoted" && sales
        ? "跟进客户"
        : "查看详情";
  const matches = (...items: string[]) =>
    items.join(" ").toLowerCase().includes(search.trim().toLowerCase());
  const shown = orders.filter(
    (o) =>
      (filter === "all" || filter === o.status) &&
      matches(
        o.customer,
        o.phone,
        o.destination,
        code(o.id),
        o.platform ?? "",
        o.platform_order_no ?? "",
      ),
  );
  const partners = suppliers.filter((s) =>
    matches(s.name, s.contact, s.region, s.phone),
  );
  const supplier = (id: number) => suppliers.find((s) => s.id === id);
  async function reload() {
    setError("");
    setLoading(true);
    try {
      const [a, b] = await Promise.all([api("orders"), api("suppliers")]);
      setOrders(a);
      setSuppliers(b);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (modal) {
      if (!el.open) el.showModal();
    } else if (el.open) el.close();
  }, [modal]);
  useEffect(() => {
    if (modal === "new" && platform === "") {
      const select = dialog.current?.querySelector<HTMLSelectElement>(
        'select[name="platform"]',
      );
      if (select) select.selectedIndex = -1;
    }
  }, [modal, platform]);
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => setMessage(""), 3200);
      return () => clearTimeout(timer);
    }
  }, [message]);
  function resetNewOrder() {
    setPlatform("");
    setPlatformOrderNo("");
    setAskDiscard(false);
  }
  function open(value: typeof modal) {
    setError("");
    setFieldError(null);
    if (value === "new" || value === null) resetNewOrder();
    setModal(value);
  }
  function clearFieldError(field: "departure" | "phone") {
    if (fieldError?.field === field) setFieldError(null);
  }
  function showFieldError(field: "departure" | "phone", message: string) {
    setError("");
    setFieldError({ field, message });
    dialog.current
      ?.querySelector<HTMLInputElement>('[name="' + field + '"]')
      ?.focus();
  }
  function formDirty() {
    if (modal !== "new") return false;
    const fields = dialog.current?.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("form input[name], form select[name], form textarea[name]");
    return [...(fields ?? [])].some((field) => field.value !== "");
  }
  function requestClose() {
    if (busy) return;
    if (askDiscard) {
      setAskDiscard(false);
      return;
    }
    if (modal === "new" && formDirty()) {
      setAskDiscard(true);
      return;
    }
    open(null);
  }
  function handleDialogClose() {
    if (!modal) return;
    if (modal === "new" && formDirty()) {
      setAskDiscard(true);
      dialog.current?.showModal();
      return;
    }
    open(null);
  }
  function navigate(dir: boolean) {
    setDirectory(dir);
    setSearch("");
    setFilter("all");
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || askDiscard) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setError("");
    setFieldError(null);
    let departureValue = data.departure;
    let phoneValue = data.phone;
    if (modal === "new") {
      if (platform !== "飞猪" && platform !== "携程" && platform !== "私域") {
        setError("请选择平台");
        return;
      }
      if (
        platform !== "私域" &&
        (typeof data.platform_order_no !== "string" ||
          data.platform_order_no.includes("\0") ||
          !data.platform_order_no.trim())
      ) {
        setError("请填写平台订单号");
        return;
      }
      const departure = validateDeparture(data.departure, new Date());
      if (!departure.ok) {
        showFieldError(departure.field, departure.error);
        return;
      }
      departureValue = departure.value;
      const phone = validatePhone(data.phone);
      if (!phone.ok) {
        showFieldError(phone.field, phone.error);
        return;
      }
      phoneValue = phone.value;
    }
    setBusy(true);
    try {
      if (modal === "supplier") {
        const added = await api("suppliers", role, data);
        setSuppliers([added, ...suppliers]);
        setMessage("供应商资料已保存");
      } else {
        let updated: Order;
        if (modal === "new") {
          const selected = platform as Platform;
          const payload: Record<string, unknown> = {
            platform: selected,
            customer: data.customer,
            phone: phoneValue,
            destination: data.destination,
            departure: departureValue,
            days: +data.days,
            travelers: +data.travelers,
            budget: +data.budget,
            needs: data.needs,
          };
          if (selected !== "私域")
            payload.platform_order_no = data.platform_order_no;
          updated = await api("orders", role, payload);
          setOrders([updated, ...orders]);
          setMessage(
            "订单已提交，内部编号 " + code(updated.id) + "，等待计调比价",
          );
        } else if (order && (assign || complete)) {
          const quotes = suppliers
            .filter((s) => data["p" + s.id])
            .map((s) => ({ supplierId: s.id, price: +data["p" + s.id] }));
          updated = await api(
            "orders/" + order.id + (assign ? "/assign" : "/complete"),
            role,
            assign
              ? { quotes, selected: +data.selected, remark: data.remark }
              : data,
          );
          setOrders(orders.map((o) => (o.id === updated.id ? updated : o)));
          setMessage(
            assign ? "已回填，等待销售跟进" : "跟进结果已保存，订单已完成",
          );
        }
      }
      setSearch("");
      setFilter("all");
      open(null);
    } catch (e) {
      const failure = e as ApiError;
      if (
        modal === "new" &&
        (failure.field === "departure" || failure.field === "phone")
      ) {
        showFieldError(failure.field, failure.message);
      } else {
        setError(failure.message);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand">
            <svg width="35" height="35" viewBox="0 0 36 36">
              <rect width="36" height="36" rx="11" fill="#007f73" />
              <path d="M6 20 28 7 21 29 17 21 25 11 14 19Z" fill="white" />
              <path d="m9 27 6-5" stroke="#9df2d7" strokeWidth="2" />
            </svg>
            行舟<span>旅游协作台</span>
          </div>
          <nav>
            {["订单管理", "供应商库"].map((n, i) => (
              <button
                key={n}
                className={directory === !!i ? "active" : ""}
                onClick={() => navigate(!!i)}
              >
                <Icon name={i ? "supplier" : "orders"} />
                {n}
              </button>
            ))}
          </nav>
          <div className="roles">
            {(["sales", "ops"] as const).map((r) => (
              <button
                disabled={loading}
                key={r}
                className={role === r ? "current" : ""}
                onClick={() => {
                  setRole(r);
                  navigate(directory);
                  void reload();
                }}
              >
                {r === "sales" ? "销售" : "计调"}
              </button>
            ))}
          </div>
          <b className="avatar">{sales ? "销" : "调"}</b>
        </div>
      </header>
      <main className="wrap">
        <div className="heading">
          <div>
            <h1>{directory ? "供应商库" : "订单管理"}</h1>
            <p>
              {directory
                ? "保存供应商的服务范围与联系方式，录入后不可修改。"
                : sales
                  ? "录入出行需求，跟进计调已回填的订单。"
                  : "查看销售需求，对比供应商报价并回填方案。"}
            </p>
          </div>
          {(directory ? !sales : sales) && (
            <button
              className="primary"
              disabled={loading}
              onClick={() => open(directory ? "supplier" : "new")}
            >
              <Icon name="plus" />
              {directory ? "新增供应商" : "新增订单"}
            </button>
          )}
        </div>
        {!directory && (
          <section className="cards">
            {(Object.keys(titles) as (keyof typeof titles)[]).map((k) => (
              <button
                key={k}
                className={"card " + k + (filter === k ? " chosen" : "")}
                onClick={() => setFilter(k)}
              >
                <i>
                  <Icon name={k} />
                </i>
                <div>
                  {titles[k]}
                  <strong>
                    {loading
                      ? "–"
                      : k === "all"
                        ? orders.length
                        : orders.filter((o) => o.status === k).length}
                  </strong>
                </div>
              </button>
            ))}
          </section>
        )}
        {!modal && error && <p role="alert">{error}</p>}
        <section className="panel">
          <div className="tools">
            <h2>
              {directory
                ? "供应商列表"
                : filter === "all"
                  ? "订单列表"
                  : titles[filter]}
              <small>{directory ? partners.length : shown.length}</small>
            </h2>
            <div className="search">
              <Icon name="search" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  directory
                    ? "搜索供应商、地区、联系人"
                    : "搜索平台单号、内部编号、客户、目的地"
                }
              />
            </div>
            <button
              aria-label="刷新"
              title="刷新"
              className="refresh"
              disabled={loading}
              onClick={reload}
            >
              <Icon name="refresh" />
            </button>
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {(directory
                    ? [
                        "供应商名称",
                        "服务地区",
                        "联系人",
                        "联系电话",
                        "服务说明",
                      ]
                    : [
                        "目的地 / 内部编号",
                        "平台",
                        "平台订单号",
                        "客户",
                        "出发日期",
                        "人数 / 天数",
                        "整团预算",
                        "订单状态",
                        "操作",
                      ]
                  ).map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {directory
                  ? partners.map((s) => (
                      <tr key={s.id}>
                        <td>{s.name}</td>
                        <td>{s.region}</td>
                        <td>{s.contact}</td>
                        <td>{s.phone}</td>
                        <td>{s.notes || "—"}</td>
                      </tr>
                    ))
                  : shown.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <div className="trip">
                            <Scene name={o.destination} />
                            <div>
                              <b>{o.destination}</b>
                              <small>{code(o.id)}</small>
                            </div>
                          </div>
                        </td>
                        <td className="nowrap">{o.platform ?? "—"}</td>
                        <td>{o.platform_order_no ?? "—"}</td>
                        <td>{o.customer}</td>
                        <td>{o.departure}</td>
                        <td>
                          {o.travelers} 人 · {o.days} 天
                        </td>
                        <td>
                          <b>{money(o.budget)}</b>
                        </td>
                        <td>
                          <span className={"tag " + o.status}>
                            {titles[o.status]}
                          </span>
                        </td>
                        <td>
                          <button className="link" onClick={() => open(o)}>
                            {action(o)}
                            <Icon name="arrow" />
                          </button>
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          {(loading || !(directory ? partners : shown).length) && (
            <p className="empty">
              {loading ? "正在读取…" : "暂无符合条件的记录"}
            </p>
          )}
        </section>
      </main>
      {message && <div role="status">{message}</div>}
      <dialog
        ref={dialog}
        onClick={(e) => {
          if (e.target === dialog.current) requestClose();
        }}
        onCancel={(e) => {
          e.preventDefault();
          requestClose();
        }}
        onClose={handleDialogClose}
      >
        {modal && (
          <form onSubmit={submit} noValidate={modal === "new"}>
            <div className="dialoghead">
              <h2>
                {order
                  ? action(order) + " · " + code(order.id)
                  : directory
                    ? "新增供应商"
                    : "新增订单"}
              </h2>
              <button
                type="button"
                disabled={busy}
                aria-label="关闭"
                onClick={requestClose}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="content">
              {modal === "new" ? (
                <div className="grid">
                  {askDiscard && (
                    <div
                      className="discard wide"
                      role="alertdialog"
                      aria-label="确认放弃"
                    >
                      <b>有未提交修改</b>
                      <span>确认放弃本次录单？继续编辑将保留全部输入。</span>
                    </div>
                  )}
                  <label>
                    平台
                    <select
                      name="platform"
                      ref={(el) => {
                        if (el && platform === "") el.selectedIndex = -1;
                      }}
                      onChange={(e) => {
                        setPlatform(e.target.value as Platform | "");
                        setPlatformOrderNo("");
                      }}
                    >
                      {platforms.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                  {platform === "私域" ? (
                    <p className="hint">
                      私域平台订单号由系统生成，无需填写或粘贴。
                    </p>
                  ) : (
                    <label>
                      平台订单号
                      <input
                        name="platform_order_no"
                        value={platformOrderNo}
                        onChange={(e) => setPlatformOrderNo(e.target.value)}
                        placeholder={
                          platform
                            ? "填写或粘贴" + platform + "平台订单号"
                            : "请先选择平台"
                        }
                      />
                    </label>
                  )}
                  <Input label="客户姓名" name="customer" max={50} />
                  <Input
                    label="联系电话"
                    name="phone"
                    max={25}
                    error={
                      fieldError?.field === "phone"
                        ? fieldError.message
                        : undefined
                    }
                    onChange={() => clearFieldError("phone")}
                  />
                  <Input
                    label="目的地"
                    name="destination"
                    placeholder="例如 云南 · 大理"
                  />
                  <Input
                    label="出发日期"
                    name="departure"
                    type="date"
                    min={tomorrowBeijing()}
                    error={
                      fieldError?.field === "departure"
                        ? fieldError.message
                        : undefined
                    }
                    onChange={() => clearFieldError("departure")}
                  />
                  <Input label="出行人数" name="travelers" number={10000} />
                  <Input label="行程天数" name="days" number={365} />
                  <Input
                    label="整团预算（元）"
                    name="budget"
                    number={2147483647}
                  />
                  <Note label="客户需求" name="needs" />
                </div>
              ) : modal === "supplier" ? (
                <div className="grid">
                  <Input label="供应商名称" name="name" />
                  <Input label="服务地区" name="region" />
                  <Input label="联系人" name="contact" max={30} />
                  <Input label="联系电话" name="phone" max={25} />
                  <Note label="服务说明" name="notes" />
                  <p className="wide">保存后不可修改或删除，请核对资料。</p>
                </div>
              ) : (
                order && (
                  <>
                    <div className="summary">
                      <b>
                        {order.destination} · {order.travelers} 人 ·{" "}
                        {order.days} 天
                      </b>
                      <span className={"tag " + order.status}>
                        {titles[order.status]}
                      </span>
                      <p>
                        平台 {order.platform ?? "—"}　平台订单号{" "}
                        {order.platform_order_no ?? "—"}　内部编号{" "}
                        {code(order.id)}
                      </p>
                      <p>
                        {order.departure} 出发　预算 {money(order.budget)}
                      </p>
                      <p>
                        {order.customer}　{order.phone}
                      </p>
                      <p>{order.needs || "无特殊需求"}</p>
                    </div>
                    {assign && (
                      <>
                        <h3>供应商比价</h3>
                        <p>填写至少三家整团报价（元），勾选最终供应商。</p>
                        {suppliers.length < 3 && (
                          <button
                            type="button"
                            className="link"
                            onClick={() => {
                              open(null);
                              navigate(true);
                            }}
                          >
                            前往供应商库补充资料
                          </button>
                        )}
                        {suppliers.map((s) => (
                          <div key={s.id} className="quote">
                            <label>
                              <input
                                type="radio"
                                required
                                name="selected"
                                value={s.id}
                              />
                              <span>
                                {s.name}
                                <small>
                                  {s.region} · {s.contact} {s.phone}
                                </small>
                                <small>{s.notes}</small>
                              </span>
                            </label>
                            <input
                              type="number"
                              min="1"
                              max="2147483647"
                              aria-label={s.name + "报价"}
                              name={"p" + s.id}
                              placeholder="整团报价"
                            />
                          </div>
                        ))}
                        <Note label="计调回填说明" name="remark" />
                      </>
                    )}
                    {order.quotes && (
                      <>
                        <h3>比价结果</h3>
                        {order.quotes.map((q) => (
                          <div
                            key={q.supplierId}
                            className={
                              "quote " +
                              (order.selected === q.supplierId ? "winner" : "")
                            }
                          >
                            <span>
                              {order.selected === q.supplierId
                                ? "✓ 已选　"
                                : ""}
                              {supplier(q.supplierId)?.name}
                            </span>
                            <b>{money(q.price)}</b>
                          </div>
                        ))}
                        <p>计调说明　{order.remark || "无"}</p>
                      </>
                    )}
                    {complete && (
                      <Note label="客户跟进结果" name="feedback" required />
                    )}
                    {order.feedback && (
                      <>
                        <h3>客户跟进结果</h3>
                        <p>{order.feedback}</p>
                      </>
                    )}
                  </>
                )
              )}
              {error && <p role="alert">{error}</p>}
            </div>
            <footer>
              {askDiscard ? (
                <>
                  <button type="button" onClick={() => setAskDiscard(false)}>
                    继续编辑
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => open(null)}
                  >
                    放弃并关闭
                  </button>
                </>
              ) : (
                <>
                  <button type="button" disabled={busy} onClick={requestClose}>
                    {order && !assign && !complete ? "关闭" : "取消"}
                  </button>
                  {(!order || assign || complete) && (
                    <button className="primary" disabled={busy || loading}>
                      {busy
                        ? "保存中…"
                        : assign
                          ? "确认回填"
                          : complete
                            ? "完成跟进"
                            : directory
                              ? "保存资料"
                              : "提交订单"}
                    </button>
                  )}
                </>
              )}
            </footer>
          </form>
        )}
      </dialog>
    </>
  );
}
