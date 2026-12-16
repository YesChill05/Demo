import {
  pool,
  respond,
  body,
  field,
  phone,
  integer,
  check,
  requiredText,
  Failure,
} from "../../../lib/api.ts";
import { privateOrderNo } from "../../../lib/private-order-no.ts";

const platforms = new Set(["飞猪", "携程", "私域"]);
const privateOrderNoFailure = "私域平台订单号生成失败";

function generatePrivateOrderNo() {
  let value: unknown;
  try {
    value = privateOrderNo.generate();
  } catch {
    throw new Failure(500, privateOrderNoFailure);
  }
  if (!privateOrderNo.isValid(value))
    throw new Failure(500, privateOrderNoFailure);
  return value;
}

export function GET() {
  return respond(
    async () =>
      (await pool.query("SELECT * FROM orders ORDER BY id DESC")).rows,
  );
}
export function POST(req: Request) {
  return respond(async () => {
    const b = await body(req, "sales");
    const platform: unknown = b.platform;
    check(
      typeof platform === "string" && platforms.has(platform),
      "请选择平台",
    );
    let platformOrderNo = "";
    if (platform === "私域") {
      check(
        !Object.prototype.hasOwnProperty.call(b, "platform_order_no"),
        "私域平台订单号由系统生成",
      );
    } else {
      platformOrderNo = requiredText(
        b.platform_order_no,
        "请填写平台订单号",
      );
    }
    const date = field(b.departure, 10);
    check(
      /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().startsWith(date),
      "出发日期无效",
    );
    const customer = field(b.customer, 50);
    const phoneNumber = phone(b.phone);
    const destination = field(b.destination, 80);
    const days = integer(b.days, 365);
    const travelers = integer(b.travelers, 10000);
    const budget = integer(b.budget);
    const needs = field(b.needs, 500, true);
    if (platform === "私域") platformOrderNo = generatePrivateOrderNo();
    try {
      return (
        await pool.query(
          "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,needs,platform_order_no,platform) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
          [
            customer,
            phoneNumber,
            destination,
            date,
            days,
            travelers,
            budget,
            needs,
            platformOrderNo,
            platform,
          ],
        )
      ).rows[0];
    } catch (error) {
      if (
        (error as { code?: string }).code === "23505" &&
        (error as { constraint?: string }).constraint === "orders_private_no_uq"
      )
        throw new Failure(500, privateOrderNoFailure);
      throw error;
    }
  }, 201);
}
