/**
 * biometric.ts — تحويل «سجل الحركات» من جهاز البصمة إلى رموز حضور (دوال نقية، تعمل في الخادم والمتصفح).
 *
 * الملف المتوقع (تصدير ZKTeco وما يشبهه): صف عناوين فيه رقم الموظف والاسم ووقت البصمة، مثل
 *   Emp ID | Name | Time | Work Code | Attendance State | Device Name
 *   01     | faez | 11/01/2026 08:08:06 | 0 | 0 | …
 * أو نموذج النظام (التاريخ والوقت في عمودين):
 *   رقم الموظف | الاسم | التاريخ | الوقت
 *   622001     | فائز  | 01/11/2026 | 08:05
 *
 * القواعد:
 *  - أي بصمة في اليوم = «ح» (كثير من الأيام فيها بصمة دخول فقط).
 *  - يوم عمل بلا بصمة = «غ».
 *  - يوم العطلة الأسبوعية: لا يُقترح شيء، إلا «ح» إن وُجدت بصمة والخانة فارغة.
 *  - لا تُستبدل «إ» (إجازة) ولا «م»، ولا «ن» إن وُجدت بصمة.
 *  - الخانة الفارغة تُعبّأ تلقائيًا؛ الخانة التي فيها رمز مختلف تُعرض «استبدالًا» غير محدد افتراضيًا.
 *  - الأيام خارج مدة خدمة الموظف أو خارج فترة التقرير لا تُمس.
 */
import { isDayOff, pad2, weekdayOf } from "./payroll";

export interface DevicePunches {
  deviceId: string;
  deviceName: string;
  /** التاريخ YYYY-MM-DD ← أوقات البصمات HH:MM مرتبة */
  days: Record<string, string[]>;
}

export interface PunchLog {
  employees: DevicePunches[];
  /** أول وآخر تاريخ في الملف (YYYY-MM-DD) */
  start: string;
  end: string;
  punches: number;
}

export class BiometricFormatError extends Error {}

const ID_HEADERS = ["emp id", "ac-no", "ac-no.", "no.", "user id", "employee id", "id", "enroll id", "رقم الموظف", "الرقم", "رقم البصمة"];
const NAME_HEADERS = ["name", "employee name", "الاسم", "اسم الموظف"];
const FIRST_NAME_HEADERS = ["first name", "الاسم الأول"];
const LAST_NAME_HEADERS = ["last name", "اسم العائلة"];
/** عمود الوقت: فيه التاريخ والوقت معًا، أو الوقت وحده مع عمود تاريخ منفصل */
const TIME_HEADERS = [
  "time", "date/time", "datetime", "date time", "check time", "checktime", "punch time",
  "الوقت", "التاريخ والوقت", "وقت البصمة",
];
const DATE_HEADERS = ["date", "التاريخ", "تاريخ البصمة", "اليوم"];
const SUMMARY_HEADERS = ["actual work", "required work", "timetable"];

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

function findCol(header: string[], names: string[]) {
  return header.findIndex((h) => names.includes(norm(h)));
}

const DT = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})[ T]+(\d{1,2}):(\d{2})/;
const D_NUM = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/;
const D_MON = /^(\d{1,2})[ /.-]([A-Za-z]{3,9})[ /.-](\d{2,4})$/;
const HM = /^(\d{1,2}):(\d{2})/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** جزء تاريخ: exact = الشهر واليوم معروفان (a = الشهر، b = اليوم)؛ وإلا a/b بترتيب الملف */
type DatePart = { y: number; a: number; b: number; exact: boolean };

function fullYear(y: string) {
  return Number(y.length === 2 ? "20" + y : y);
}

function parseDatePart(v: unknown): DatePart | null {
  if (v instanceof Date) return { y: v.getUTCFullYear(), a: v.getUTCMonth() + 1, b: v.getUTCDate(), exact: true };
  const t = String(v ?? "").trim();
  let m = D_MON.exec(t);
  if (m) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    return mon < 0 ? null : { y: fullYear(m[3]), a: mon + 1, b: Number(m[1]), exact: true };
  }
  m = D_NUM.exec(t);
  if (!m) return null;
  if (m[1].length === 4) return { y: Number(m[1]), a: Number(m[2]), b: Number(m[3]), exact: true }; // YYYY-MM-DD
  return { y: fullYear(m[3]), a: Number(m[1]), b: Number(m[2]), exact: false };
}

/** وقت وحده: "08:05" أو كسر يوم من Excel (0.3368) أو وقت محفوظ كتاريخ 1899 */
function parseTimeOnly(v: unknown): string | null {
  if (v instanceof Date) return `${pad2(v.getUTCHours())}:${pad2(v.getUTCMinutes())}`;
  const t = String(v ?? "").trim();
  const m = HM.exec(t);
  if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) return `${pad2(Number(m[1]))}:${m[2]}`;
  const f = Number(t);
  if (t && Number.isFinite(f) && f >= 0 && f < 1) {
    const min = Math.round(f * 1440) % 1440;
    return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
  }
  return null;
}

/**
 * يقرأ صفوف الورقة (كل خلية نص أو تاريخ) ويعيد البصمات مجمعة لكل موظف ويوم.
 * يقبل: تصدير الجهاز (التاريخ والوقت في عمود واحد)، أو التاريخ والوقت في عمودين منفصلين (مثل نموذج النظام)،
 * والاسم في عمود واحد أو عمودين (الاسم الأول + اسم العائلة). السطر بلا رقم موظف يُعرَّف بالاسم.
 */
export function parsePunchLog(rows: unknown[][]): PunchLog {
  const isHeader = (r: unknown[]) =>
    r.some((c) => TIME_HEADERS.includes(norm(c))) &&
    r.some((c) => [...ID_HEADERS, ...NAME_HEADERS, ...FIRST_NAME_HEADERS].includes(norm(c)));
  const headerIdx = rows.findIndex(isHeader);
  if (headerIdx < 0) {
    if (rows.some((r) => r.filter((c) => SUMMARY_HEADERS.includes(norm(c))).length >= 2)) {
      throw new BiometricFormatError(
        "هذا تقرير ملخص يومي وليس سجل الحركات — صدّر من برنامج البصمة تقرير «سجل الحركات / Attendance Log» الذي يُظهر وقت كل بصمة، أو استخدم «نموذج البصمة» من هذه الشاشة",
      );
    }
    throw new BiometricFormatError(
      "لم أجد صف العناوين (رقم الموظف أو الاسم، ووقت البصمة) — استخدم تقرير «سجل الحركات» من جهاز البصمة، أو نزّل «نموذج البصمة» من هذه الشاشة واملأه",
    );
  }
  const header = rows[headerIdx].map((c) => String(c ?? ""));
  const cId = findCol(header, ID_HEADERS);
  const cName = findCol(header, NAME_HEADERS);
  const cFirst = findCol(header, FIRST_NAME_HEADERS);
  const cLast = findCol(header, LAST_NAME_HEADERS);
  const cTime = findCol(header, TIME_HEADERS);
  const cDate = findCol(header, DATE_HEADERS);

  // نقرأ الأجزاء أولًا ثم نحدد ترتيب اليوم والشهر من الملف كله (11/16 = شهر/يوم)
  type Raw = { id: string; name: string; hm: string; d: DatePart; separate: boolean };
  const raws: Raw[] = [];
  for (const [i, r] of rows.slice(headerIdx + 1).entries()) {
    const t = r[cTime];
    if (t == null || t === "") continue;
    const name = (cName >= 0 ? String(r[cName] ?? "") : [cFirst, cLast].filter((c) => c >= 0).map((c) => String(r[c] ?? "").trim()).join(" "))
      .trim()
      .replace(/\s+/g, " ");
    const id = (cId >= 0 ? String(r[cId] ?? "").trim() : "") || name;
    if (!id) continue;
    const line = headerIdx + i + 2;

    // التاريخ والوقت في خلية واحدة
    if (t instanceof Date && t.getUTCFullYear() >= 1990) {
      const hm = `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`;
      raws.push({ id, name, hm, d: parseDatePart(t)!, separate: false });
      continue;
    }
    const m = t instanceof Date ? null : DT.exec(String(t).trim());
    if (m) {
      const hm = `${pad2(Number(m[4]))}:${m[5]}`;
      const d = parseDatePart(`${m[1]}/${m[2]}/${m[3]}`)!;
      raws.push({ id, name, hm, d, separate: false });
      continue;
    }
    // الوقت وحده + عمود التاريخ
    const hm = parseTimeOnly(t);
    if (!hm) throw new BiometricFormatError(`وقت بصمة غير مفهوم في السطر ${line}: «${String(t)}» — اكتبه بصيغة 08:05`);
    if (cDate < 0) throw new BiometricFormatError(`السطر ${line}: الوقت بلا تاريخ — أضف عمود «التاريخ» أو اكتب التاريخ والوقت معًا`);
    const d = parseDatePart(r[cDate]);
    if (!d) throw new BiometricFormatError(`تاريخ غير مفهوم في السطر ${line}: «${String(r[cDate] ?? "")}» — اكتبه بصيغة 01/11/2026`);
    raws.push({ id, name, hm, d, separate: true });
  }
  if (!raws.length) throw new BiometricFormatError("الملف لا يحتوي على أي بصمة");
  // التواريخ الرقمية الملتبسة (01/11/2026): إن ظهر في الجزء الثاني رقم > 12 فهي شهر/يوم، وإن ظهر في الأول فيوم/شهر؛
  // وإلا فالعمود المنفصل يوم/شهر (كما يُكتب بالعربية)، والتاريخ والوقت معًا شهر/يوم (تصدير ZKTeco الافتراضي)
  const amb = raws.filter((r) => !r.d.exact);
  const dayFirst = amb.some((r) => r.d.b > 12) ? false : amb.some((r) => r.d.a > 12) ? true : amb.some((r) => r.separate);

  const map = new Map<string, DevicePunches>();
  let start = "9999-12-31";
  let end = "0000-01-01";
  for (const r of raws) {
    const swap = !r.d.exact && dayFirst;
    const month = swap ? r.d.b : r.d.a;
    const day = swap ? r.d.a : r.d.b;
    if (month < 1 || month > 12 || day < 1 || day > 31) throw new BiometricFormatError(`تاريخ غير صحيح في الملف: ${r.d.a}/${r.d.b}/${r.d.y}`);
    const date = `${r.d.y}-${pad2(month)}-${pad2(day)}`;
    if (date < start) start = date;
    if (date > end) end = date;
    const e = map.get(r.id) ?? { deviceId: r.id, deviceName: r.name, days: {} };
    if (!e.deviceName && r.name) e.deviceName = r.name;
    (e.days[date] ??= []).push(r.hm);
    map.set(r.id, e);
  }
  for (const e of map.values()) for (const d of Object.values(e.days)) d.sort();
  const employees = [...map.values()].sort((x, y) => x.deviceId.localeCompare(y.deviceId, "en", { numeric: true }));
  return { employees, start, end, punches: raws.length };
}

/** أقل فرق بين أول بصمة وآخرها حتى تُعدّ الأخيرة خروجًا (أقل منه = بصمة مكررة بالخطأ) */
export const MIN_SHIFT_MINUTES = 30;

/** الدخول والخروج من بصمات يوم مرتبة: أول بصمة دخول، وآخرها خروج إن بعدت عنها 30 دقيقة على الأقل. */
export function dayInOut(times: readonly string[]): { checkIn: string | null; checkOut: string | null } {
  if (!times.length) return { checkIn: null, checkOut: null };
  const first = times[0];
  const last = times[times.length - 1];
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return { checkIn: first, checkOut: min(last) - min(first) >= MIN_SHIFT_MINUTES ? last : null };
}

/** يقترح الموظف لرقم/اسم في الجهاز: الرقم المحفوظ في بياناته، ثم رقمه في النظام، ثم الاسم مطابقًا. */
export function guessEmployee<E extends { id: string; code: string; name: string; deviceId: string | null }>(
  device: Pick<DevicePunches, "deviceId" | "deviceName">,
  employees: readonly E[],
): E | undefined {
  const n = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
  return (
    employees.find((e) => e.deviceId === device.deviceId) ??
    employees.find((e) => !e.deviceId && e.code === device.deviceId) ??
    employees.find((e) => !e.deviceId && !!device.deviceName && n(e.name) === n(device.deviceName))
  );
}

export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (d <= last) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export interface PlanEmployee {
  id: string;
  hireDate: string | null;
  endDate: string | null;
}

export type CellKind =
  | "fill" //      خانة فارغة ستُعبأ
  | "overwrite" // خانة فيها رمز مختلف (غير محددة افتراضيًا)
  | "same" //      الرمز الحالي يطابق المقترح
  | "kept" //      إجازة/م/ن تبقى كما هي
  | "off" //       عطلة أسبوعية بلا بصمة
  | "inactive"; // خارج مدة الخدمة

export interface PlanCell {
  date: string;
  current: string | null;
  proposed: string | null;
  kind: CellKind;
  /** أوقات البصمات في هذا اليوم */
  times: string[];
}

const KEEP_ALWAYS = new Set(["إ", "م"]);

/** يقترح رمز كل يوم في فترة التقرير لموظف واحد. current: التاريخ ← الرمز الحالي. */
export function planEmployee(
  emp: PlanEmployee,
  punches: Record<string, string[]>,
  current: Record<string, string | null | undefined>,
  start: string,
  end: string,
  weeklyOffDay: number | readonly number[],
  holidays: ReadonlySet<string> = new Set(),
): PlanCell[] {
  return datesBetween(start, end).map((date) => {
    const times = punches[date] ?? [];
    const cur = current[date] ?? null;
    const base = { date, current: cur, times };
    if ((emp.hireDate && date < emp.hireDate) || (emp.endDate && date > emp.endDate)) return { ...base, proposed: null, kind: "inactive" };
    const isOff = isDayOff(date, weeklyOffDay, holidays);
    if (isOff && !times.length) return { ...base, proposed: null, kind: "off" };
    if (cur && (KEEP_ALWAYS.has(cur) || (cur === "ن" && times.length))) return { ...base, proposed: cur, kind: "kept" };
    if (isOff && cur) return { ...base, proposed: cur, kind: "kept" };
    const proposed = times.length ? "ح" : "غ";
    if (cur === proposed) return { ...base, proposed, kind: "same" };
    return { ...base, proposed, kind: cur ? "overwrite" : "fill" };
  });
}

/** هل تُحفظ هذه الخانة افتراضيًا؟ */
export function selectedByDefault(cell: PlanCell) {
  return cell.kind === "fill";
}
