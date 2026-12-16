import {
  pool,
  respond,
  body,
  field,
  integer,
  check,
} from "../../../../../lib/api.ts";
import type { Quote } from "../../../../../lib/types.ts";
export function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; action: string }> },
) {
  return respond(async () => {
    const { id, action } = await ctx.params;
    check(action === "assign" || action === "complete", "未知操作", 404);
    check(/^[1-9]\d*$/.test(id), "订单编号错误");
    const key = integer(Number(id));
    const b = await body(req, action === "assign" ? "ops" : "sales");
    let result;
    if (action === "assign") {
      check(
        Array.isArray(b.quotes) && b.quotes.length >= 3,
        "请至少提供三家报价",
      );
      const quotes: Quote[] = b.quotes.map((q: Quote) => ({
        supplierId: integer(q?.supplierId),
        price: integer(q?.price),
      }));
      const ids = quotes.map((q) => q.supplierId);
      check(new Set(ids).size === ids.length, "供应商不能重复");
      check(ids.includes(integer(b.selected)), "请选择已报价的供应商");
      check(
        (
          await pool.query("SELECT id FROM suppliers WHERE id=ANY($1::int[])", [
            ids,
          ])
        ).rows.length === ids.length,
        "供应商不存在",
      );
      result = await pool.query(
        "UPDATE orders SET quotes=$2::jsonb,selected=$3,remark=$4,quoted_at=now(),status='quoted' WHERE id=$1 AND status='pending' RETURNING *",
        [key, JSON.stringify(quotes), b.selected, field(b.remark, 500, true)],
      );
    } else {
      result = await pool.query(
        "UPDATE orders SET feedback=$2,completed_at=now(),status='done' WHERE id=$1 AND status='quoted' RETURNING *",
        [key, field(b.feedback)],
      );
    }
    if (!result.rows.length) {
      check(
        (await pool.query("SELECT id FROM orders WHERE id=$1", [key])).rows
          .length,
        "订单不存在",
        404,
      );
      check(false, "订单状态已变化，请刷新后查看", 409);
    }
    return result.rows[0];
  });
}
