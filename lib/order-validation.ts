import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export type OrderField = "departure" | "phone";
export type FieldResult<T> =
  { ok: true; value: T } | { ok: false; field: OrderField; error: string };

export const departureMessages = {
  invalid: "出发日期无效",
  notTomorrow: "出发日期最早为北京时间明天",
} as const;
export const phoneMessage = "联系电话格式错误";

export function beijingDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return (
    part("year").padStart(4, "0") +
    "-" +
    part("month").padStart(2, "0") +
    "-" +
    part("day").padStart(2, "0")
  );
}

export function validateDeparture(
  value: unknown,
  now: Date,
): FieldResult<string> {
  if (typeof value !== "string") {
    return { ok: false, field: "departure", error: departureMessages.invalid };
  }
  const date = value.trim();
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    return { ok: false, field: "departure", error: departureMessages.invalid };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return { ok: false, field: "departure", error: departureMessages.invalid };
  }
  if (date <= beijingDate(now)) {
    return {
      ok: false,
      field: "departure",
      error: departureMessages.notTomorrow,
    };
  }
  return { ok: true, value: date };
}

export function validatePhone(value: unknown): FieldResult<string> {
  const fail = { ok: false, field: "phone", error: phoneMessage } as const;
  if (typeof value !== "string") return fail;
  const text = value.trim();
  if (!text || text.length > 25 || !/^\+?[0-9 -]+$/.test(text)) return fail;
  const compact = text.replace(/[ -]/g, "");
  if (compact.startsWith("+")) {
    const parsed = parsePhoneNumberFromString(compact);
    if (!parsed || !parsed.isValid() || parsed.number !== compact) return fail;
    return { ok: true, value: text };
  }
  if (!/^1\d{10}$/.test(compact)) return fail;
  const parsed = parsePhoneNumberFromString(compact, "CN");
  if (
    !parsed ||
    !parsed.isValid() ||
    parsed.getType() !== "MOBILE" ||
    parsed.number !== "+86" + compact
  ) {
    return fail;
  }
  return { ok: true, value: text };
}
