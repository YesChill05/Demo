// 可重复执行的增量迁移，由 db/init.mjs 在建表后于同一事务中逐条执行。
export const migrations = [
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_order_no text",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform text",
  `DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM orders
    WHERE platform = '私域' AND platform_order_no IS NOT NULL
    GROUP BY platform_order_no
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION '历史私域订单存在重复平台订单号，迁移已中止，请人工核对';
  END IF;
END $$`,
  "CREATE UNIQUE INDEX IF NOT EXISTS orders_private_no_uq ON orders(platform_order_no) WHERE platform='私域'",
];
