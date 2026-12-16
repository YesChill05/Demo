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
 CHECK ((status='pending')=(selected IS NULL)),
 CHECK ((status='done')=(feedback IS NOT NULL))
);
