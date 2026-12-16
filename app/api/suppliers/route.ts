import { pool, respond, body, field, phone } from "../../../lib/api.ts";
export function GET() {
  return respond(
    async () =>
      (await pool.query("SELECT * FROM suppliers ORDER BY id DESC")).rows,
  );
}
export function POST(req: Request) {
  return respond(async () => {
    const b = await body(req, "ops");
    return (
      await pool.query(
        "INSERT INTO suppliers(name,region,contact,phone,notes) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [
          field(b.name, 80),
          field(b.region, 80),
          field(b.contact, 30),
          phone(b.phone),
          field(b.notes, 500, true),
        ],
      )
    ).rows[0];
  }, 201);
}
