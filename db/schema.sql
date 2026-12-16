CREATE TABLE IF NOT EXISTS suppliers (
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 name varchar(80) UNIQUE NOT NULL,
 region varchar(80) NOT NULL,
 contact varchar(30) NOT NULL,
 phone varchar(25) NOT NULL,
 notes varchar(500) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION reject_supplier_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION '供应商资料仅可新增';
END $$;
DROP TRIGGER IF EXISTS immutable_supplier ON suppliers;
CREATE TRIGGER immutable_supplier BEFORE UPDATE OR DELETE OR TRUNCATE ON suppliers
 FOR EACH STATEMENT EXECUTE FUNCTION reject_supplier_change();

CREATE TABLE IF NOT EXISTS orders (
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer varchar(50) NOT NULL,
 phone varchar(25) NOT NULL,
 destination varchar(80) NOT NULL,
 departure date NOT NULL,
 days integer NOT NULL CHECK(days BETWEEN 1 AND 365),
 travelers integer NOT NULL CHECK(travelers BETWEEN 1 AND 10000),
 budget integer NOT NULL CHECK(budget>0),
 needs varchar(500) NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','quoted','done')),
 quotes jsonb,
 selected integer REFERENCES suppliers(id),
 remark varchar(500),
 feedback varchar(500),
 created_at timestamptz NOT NULL DEFAULT now(),
 quoted_at timestamptz,
 completed_at timestamptz,
 platform text,
 platform_order_no text,
 CHECK ((status='pending')=(selected IS NULL)),
 CHECK ((status='done')=(feedback IS NOT NULL))
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_order_no text;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_platform_pair_chk' AND conrelid='orders'::regclass) THEN
  ALTER TABLE orders ADD CONSTRAINT orders_platform_pair_chk CHECK (
   (platform IS NULL AND platform_order_no IS NULL)
   OR (platform IS NOT NULL AND platform_order_no IS NOT NULL)
  );
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_platform_valid_chk' AND conrelid='orders'::regclass) THEN
  ALTER TABLE orders ADD CONSTRAINT orders_platform_valid_chk CHECK (
   platform IS NULL OR platform IN ('飞猪','携程','私域')
  );
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_platform_no_nonempty_chk' AND conrelid='orders'::regclass) THEN
  ALTER TABLE orders ADD CONSTRAINT orders_platform_no_nonempty_chk CHECK (
   platform_order_no IS NULL OR platform_order_no !~ '^\s*$'
  );
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_private_no_format_chk' AND conrelid='orders'::regclass) THEN
  ALTER TABLE orders ADD CONSTRAINT orders_private_no_format_chk CHECK (
   platform IS DISTINCT FROM '私域'
   OR platform_order_no ~ '^SY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  );
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS orders_private_no_uidx
 ON orders(platform_order_no) WHERE platform='私域';
