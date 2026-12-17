import {
  pool,
  respond,
  body,
  field,
  integer,
  check,
  privateOrderNo,
  failure,
  orderClock,
} from "../../../lib/api.ts";
import {
  validateDeparture,
  validatePhone,
} from "../../../lib/order-validation.ts";
import type { Platform } from "../../../lib/types.ts";
export function GET() {
  return respond(
    async () =>
      (await pool.query("SELECT * FROM orders ORDER BY id DESC")).rows,
  );
}
export function POST(req: Request) {
  return respond(async () => {
    const b = await body(req, "sales");
    const now = orderClock.now();
    check(
      b.platform === "飞猪" || b.platform === "携程" || b.platform === "私域",
      "请选择平台",
    );
    const platform: Platform = b.platform;
    let platformOrderNo: string | null = null;
    if (platform === "私域") {
      check(
        !Object.prototype.hasOwnProperty.call(b, "platform_order_no"),
        "私域平台订单号由系统生成",
      );
    } else {
      check(
        typeof b.platform_order_no === "string" &&
          !b.platform_order_no.includes("\0") &&
          b.platform_order_no.trim() !== "",
        "请填写平台订单号",
      );
      platformOrderNo = b.platform_order_no.trim();
    }
    const departure = validateDeparture(b.departure, now);
    if (!departure.ok) failure(departure.error, 400, departure.field);
    const phone = validatePhone(b.phone);
    if (!phone.ok) failure(phone.error, 400, phone.field);
    const customer = field(b.customer, 50);
    const destination = field(b.destination, 80);
    const days = integer(b.days, 365);
    const travelers = integer(b.travelers, 10000);
    const budget = integer(b.budget);
    const needs = field(b.needs, 500, true);
    if (platform === "私域") platformOrderNo = privateOrderNo();
    return (
      await pool.query(
        "INSERT INTO orders(platform,platform_order_no,customer,phone,destination,departure,days,travelers,budget,needs) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
        [
          platform,
          platformOrderNo,
          customer,
          phone.value,
          destination,
          departure.value,
          days,
          travelers,
          budget,
          needs,
        ],
      )
    ).rows[0];
  }, 201);
}
