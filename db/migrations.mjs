// 可重复执行的增量迁移，由 db/init.mjs 在建表后于同一事务中逐条执行。
export const migrations = [
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_order_no text",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform text",
];
