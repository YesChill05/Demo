import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Role } from "./types.ts";
const shared = globalThis as typeof globalThis & { travelPool?: pg.Pool };
export const pool = (shared.travelPool ??= new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 4000,
}));
// Return calendar dates without converting them to a local midnight.
pg.types.setTypeParser(1082, (value) => value);
class Failure extends Error {
  status: number;
  field?: string;
  constructor(status: number, msg: string, field?: string) {
    super(msg);
    this.status = status;
    this.field = field;
  }
}
export function failure(message: string, status = 400, field?: string): never {
  throw new Failure(status, message, field);
}
export function check(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new Failure(status, message);
}
export function integer(value: unknown, max = 2147483647) {
  check(
    typeof value === "number" &&
      Number.isInteger(value) &&
      value > 0 &&
      value <= max,
    "请输入 1 至 " + max + " 的整数",
  );
  return value;
}
export function field(value: unknown, max = 500, optional = false) {
  if (optional && value === undefined) return "";
  check(
    typeof value === "string" &&
      (optional || value.trim()) &&
      value.trim().length <= max &&
      !value.includes("\0"),
    "请检查必填项及字段长度",
  );
  return value.trim();
}
export function phone(value: unknown) {
  const number = field(value, 25);
  check(
    /^\+?[\d -]{6,24}$/.test(number) && number.replace(/\D/g, "").length >= 6,
    "联系电话格式错误",
  );
  return number;
}
export async function body(request: Request, role: Role) {
  check(request.headers.get("x-role") === role, "当前角色无操作权限", 403);
  const data = await request.json().catch(() => null);
  check(
    data && typeof data === "object" && !Array.isArray(data),
    "请输入 JSON 对象",
  );
  return data;
}
export const orderClock = {
  now: () => new Date(),
};
const privateNoPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const privateNoGenerator = {
  create: () => randomUUID(),
};
export function privateOrderNo() {
  let value: string;
  try {
    value = privateNoGenerator.create();
  } catch {
    throw new Failure(500, "私域平台订单号生成失败");
  }
  check(
    typeof value === "string" && privateNoPattern.test(value),
    "私域平台订单号生成失败",
    500,
  );
  return "SY-" + value;
}
export async function respond(run: () => Promise<unknown>, status = 200) {
  try {
    return Response.json(
      { data: await run() },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (e instanceof Failure)
      return Response.json(
        e.field ? { field: e.field, error: e.message } : { error: e.message },
        { status: e.status },
      );
    const error = e as { code?: string; constraint?: string };
    if (error.code === "23505") {
      if (error.constraint === "orders_private_no_uidx")
        return Response.json(
          { error: "私域平台订单号生成失败" },
          { status: 500 },
        );
      return Response.json({ error: "供应商已存在" }, { status: 409 });
    }
    console.error(e);
    return Response.json(
      { error: "服务异常，请检查数据库连接及初始化状态" },
      { status: 500 },
    );
  }
}
