import {
  pool,
  respond,
  body,
  field,
  phone,
  integer,
  check,
  requiredText,
} from "../../../lib/api.ts";
export function GET() {
  return respond(
    async () =>
      (await pool.query("SELECT * FROM orders ORDER BY id DESC")).rows,
  );
}
export function POST(req: Request) {
  return respond(async () => {
    const b = await body(req, "sales");
    const platformOrderNo = requiredText(
      b.platform_order_no,
      "请填写平台订单号",
    );
    const platform = requiredText(b.platform, "请填写平台标识");
    const date = field(b.departure, 10);
    check(
      /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().startsWith(date),
      "出发日期无效",
    );
    return (
      await pool.query(
        "INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,needs,platform_order_no,platform) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
        [
          field(b.customer, 50),
          phone(b.phone),
          field(b.destination, 80),
          date,
          integer(b.days, 365),
          integer(b.travelers, 10000),
          integer(b.budget),
          field(b.needs, 500, true),
          platformOrderNo,
          platform,
        ],
      )
    ).rows[0];
  }, 201);
}
