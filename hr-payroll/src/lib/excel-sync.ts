/**
 * excel-sync.ts — قراءة ملف «الإجازات والخصومات والإضافي» (دوال نقية، بلا قاعدة بيانات).
 *
 * الملف (نموذج النظام) فيه ثلاث أوراق، الصف الأول عناوين والبيانات من الصف الثاني:
 *   الإجازات : رقم الموظف | الاسم | من تاريخ | إلى تاريخ | النوع (إجازة / مرضي) | ملاحظات
 *   الخصومات : رقم الموظف | الاسم | التاريخ | البند (تأخير / غرامة / سلفة / خصم آخر) | دقائق التأخير | المبلغ | ملاحظات
 *   الإضافي  : رقم الموظف | الاسم | التاريخ | البند (ساعات إضافية / مكافأة) | الوقت الفعلي (س.د) | مبلغ المكافأة | ملاحظات
 *
 * المزامنة باتجاه واحد (الملف ← الموقع): سطور الموقع القادمة من الملف تُطابَق مع الملف تمامًا،
 * وأي خطأ في الملف يوقف المزامنة كلها حتى لا يُحذف شيء بسبب سطر خاطئ.
 */
import { DEDUCTION_ITEMS, EXTRA_ITEMS, isDayOff, isValidHM, pad2 } from "./payroll";

export const SYNC_SHEETS = { leaves: "الإجازات", deductions: "الخصومات", extras: "الإضافي" } as const;

/** رمز الحضور لكل نوع إجازة */
export const LEAVE_TYPES: Record<string, "إ" | "م"> = { "إجازة": "إ", "اجازة": "إ", "إ": "إ", "مرضي": "م", "مرضية": "م", "م": "م" };

const COLS = {
  code: ["رقم الموظف", "الرقم"],
  name: ["الاسم", "اسم الموظف"],
  from: ["من تاريخ", "من"],
  to: ["إلى تاريخ", "الى تاريخ", "إلى"],
  type: ["النوع", "نوع الإجازة"],
  date: ["التاريخ"],
  item: ["البند"],
  minutes: ["دقائق التأخير"],
  amount: ["المبلغ"],
  time: ["الوقت الفعلي", "الوقت الفعلي (س.د)", "الساعات"],
  bonus: ["مبلغ المكافأة"],
  notes: ["ملاحظات"],
} as const;

export type Cell = string | number | boolean | Date | null | undefined;
/** ورقة: صفوف من الخلايا (الصف الأول عناوين) */
export type SheetRows = Cell[][];

export interface SyncEmployee {
  id: string;
  code: string;
  name: string;
  hireDate: string | null;
  endDate: string | null;
  weeklyOff?: string | null;
}

export interface PlannedLeaveDay { employeeId: string; date: string; code: "إ" | "م" }
export interface PlannedExtra { employeeId: string; date: string; item: string; actualTime: number | null; bonusAmount: number | null; notes: string | null }
export interface PlannedDeduction { employeeId: string; date: string; item: string; lateMinutes: number | null; amount: number | null; notes: string | null }
export interface SyncError { sheet: string; line: number; message: string }

export interface SyncPlan {
  leaveDays: PlannedLeaveDay[];
  extras: PlannedExtra[];
  deductions: PlannedDeduction[];
  errors: SyncError[];
  /** الأوراق الموجودة في الملف (الورقة الغائبة لا تُزامَن، فلا يُحذف ما يخصها) */
  sheets: { leaves: boolean; extras: boolean; deductions: boolean };
}

const norm = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** تاريخ من خلية: رقم Excel التسلسلي، أو Date، أو نص يوم/شهر/سنة أو سنة-شهر-يوم أو 01-Nov-2026 */
export function cellDate(v: Cell): string | null {
  if (v == null || v === "") return null;
  let y: number, m: number, d: number;
  if (v instanceof Date) {
    [y, m, d] = [v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()];
  } else if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    const dt = new Date(Math.round((v - 25569) * 86400000));
    [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
  } else {
    const t = String(v).trim();
    let r = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(t);
    if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
    else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t))) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3].length === 2 ? "20" + r[3] : r[3])];
    else if ((r = /^(\d{1,2})[ /.-]([A-Za-z]{3,9})[ /.-](\d{4})$/.exec(t))) {
      const i = MONTHS.indexOf(r[2].slice(0, 3).toLowerCase());
      if (i < 0) return null;
      [d, m, y] = [Number(r[1]), i + 1, Number(r[3])];
    } else return null;
  }
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const iso = `${y}-${pad2(m)}-${pad2(d)}`;
  // يرفض 31/11 وما شابه
  const back = new Date(Date.UTC(y, m - 1, d));
  return back.getUTCMonth() === m - 1 ? iso : null;
}

function cellNum(v: Cell): number | null | "bad" {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim().replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : "bad";
}

function header(rows: SheetRows) {
  const h = (rows[0] ?? []).map(norm);
  const col = (names: readonly string[]) => h.findIndex((x) => names.includes(x));
  return col;
}

function datesBetween(a: string, b: string): string[] {
  const out: string[] = [];
  const d = new Date(`${a}T00:00:00Z`);
  const end = new Date(`${b}T00:00:00Z`);
  for (; d <= end; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

/** يقرأ الأوراق الثلاث ويعيد الخطة: أيام الإجازة، وسطور الإضافي والخصم، والأخطاء. */
export function planExcelSync(
  book: Partial<Record<(typeof SYNC_SHEETS)[keyof typeof SYNC_SHEETS], SheetRows>>,
  employees: readonly SyncEmployee[],
  opts: { weeklyOffDay: number; holidays?: ReadonlySet<string> },
): SyncPlan {
  const errors: SyncError[] = [];
  const byCode = new Map(employees.map((e) => [e.code.trim(), e]));
  const byName = new Map(employees.map((e) => [norm(e.name).toLowerCase(), e]));

  /** الموظف من الرقم أو الاسم؛ يسجّل الخطأ ويعيد null إن لم يُعرف */
  function employeeOf(sheet: string, line: number, code: Cell, name: Cell): SyncEmployee | null {
    const c = typeof code === "number" ? String(Math.round(code)) : norm(code);
    const n = norm(name).toLowerCase();
    const e = (c && byCode.get(c)) || (n && byName.get(n)) || null;
    if (!e) errors.push({ sheet, line, message: c || n ? `موظف غير موجود: ${c || norm(name)} — اكتب رقمه كما في ورقة «الموظفون»` : "رقم الموظف أو اسمه مطلوب" });
    return e;
  }
  const inService = (e: SyncEmployee, date: string) => (!e.hireDate || date >= e.hireDate) && (!e.endDate || date <= e.endDate);
  const isEmpty = (r: Cell[]) => r.every((c) => c == null || String(c).trim() === "");

  // ── الإجازات ──
  const leaveMap = new Map<string, PlannedLeaveDay>();
  const lv = book[SYNC_SHEETS.leaves];
  if (lv) {
    const col = header(lv);
    const [cCode, cName, cFrom, cTo, cType] = [col(COLS.code), col(COLS.name), col(COLS.from), col(COLS.to), col(COLS.type)];
    if (cFrom < 0 || (cCode < 0 && cName < 0)) errors.push({ sheet: SYNC_SHEETS.leaves, line: 1, message: "صف العناوين غير صحيح — استخدم نموذج النظام" });
    else
      lv.slice(1).forEach((r, i) => {
        const line = i + 2;
        if (!r || isEmpty(r)) return;
        const e = employeeOf(SYNC_SHEETS.leaves, line, r[cCode], r[cName]);
        const from = cellDate(r[cFrom]);
        const to = cTo >= 0 && r[cTo] != null && r[cTo] !== "" ? cellDate(r[cTo]) : from;
        const typeRaw = cType >= 0 ? norm(r[cType]) : "إجازة";
        const code = LEAVE_TYPES[typeRaw || "إجازة"];
        if (!from) return void errors.push({ sheet: SYNC_SHEETS.leaves, line, message: "«من تاريخ» غير صحيح — اكتبه بصيغة 01/12/2026" });
        if (!to) return void errors.push({ sheet: SYNC_SHEETS.leaves, line, message: "«إلى تاريخ» غير صحيح — اكتبه بصيغة 05/12/2026" });
        if (to < from) return void errors.push({ sheet: SYNC_SHEETS.leaves, line, message: "«إلى تاريخ» قبل «من تاريخ»" });
        if (datesBetween(from, to).length > 90) return void errors.push({ sheet: SYNC_SHEETS.leaves, line, message: "مدة الإجازة أكثر من 90 يومًا — قسّمها على أكثر من سطر" });
        if (!code) return void errors.push({ sheet: SYNC_SHEETS.leaves, line, message: "النوع: «إجازة» أو «مرضي»" });
        if (!e) return;
        const off = e.weeklyOff ? e.weeklyOff.split(",").map(Number) : [opts.weeklyOffDay];
        for (const date of datesBetween(from, to)) {
          // لا تُكتب الإجازة في العطلة الأسبوعية أو الرسمية أو خارج مدة الخدمة
          if (!inService(e, date) || isDayOff(date, off, opts.holidays)) continue;
          leaveMap.set(`${e.id}|${date}`, { employeeId: e.id, date, code });
        }
      });
  }

  // ── الخصومات ──
  const deductions: PlannedDeduction[] = [];
  const dd = book[SYNC_SHEETS.deductions];
  if (dd) {
    const col = header(dd);
    const [cCode, cName, cDate, cItem, cMin, cAmt, cNotes] = [col(COLS.code), col(COLS.name), col(COLS.date), col(COLS.item), col(COLS.minutes), col(COLS.amount), col(COLS.notes)];
    if (cDate < 0 || cItem < 0 || (cCode < 0 && cName < 0)) errors.push({ sheet: SYNC_SHEETS.deductions, line: 1, message: "صف العناوين غير صحيح — استخدم نموذج النظام" });
    else
      dd.slice(1).forEach((r, i) => {
        const line = i + 2;
        if (!r || isEmpty(r)) return;
        const S = SYNC_SHEETS.deductions;
        const e = employeeOf(S, line, r[cCode], r[cName]);
        const date = cellDate(r[cDate]);
        const item = norm(r[cItem]);
        const min = cMin >= 0 ? cellNum(r[cMin]) : null;
        const amt = cAmt >= 0 ? cellNum(r[cAmt]) : null;
        if (!date) return void errors.push({ sheet: S, line, message: "التاريخ غير صحيح — اكتبه بصيغة 01/12/2026" });
        if (!(DEDUCTION_ITEMS as readonly string[]).includes(item)) return void errors.push({ sheet: S, line, message: `البند: ${DEDUCTION_ITEMS.join(" أو ")}` });
        if (min === "bad" || amt === "bad") return void errors.push({ sheet: S, line, message: "رقم غير صحيح في الدقائق أو المبلغ" });
        if (item === "تأخير" && !min) return void errors.push({ sheet: S, line, message: "التأخير يحتاج «دقائق التأخير»" });
        if (item !== "تأخير" && !amt) return void errors.push({ sheet: S, line, message: `«${item}» يحتاج «المبلغ»` });
        if (!e) return;
        if (!inService(e, date)) return void errors.push({ sheet: S, line, message: "التاريخ خارج مدة خدمة الموظف" });
        deductions.push({
          employeeId: e.id, date, item,
          lateMinutes: item === "تأخير" ? (min as number) : null,
          amount: item === "تأخير" ? null : (amt as number),
          notes: cNotes >= 0 ? norm(r[cNotes]) || null : null,
        });
      });
  }

  // ── الإضافي ──
  const extras: PlannedExtra[] = [];
  const ex = book[SYNC_SHEETS.extras];
  if (ex) {
    const col = header(ex);
    const [cCode, cName, cDate, cItem, cTime, cBonus, cNotes] = [col(COLS.code), col(COLS.name), col(COLS.date), col(COLS.item), col(COLS.time), col(COLS.bonus), col(COLS.notes)];
    if (cDate < 0 || cItem < 0 || (cCode < 0 && cName < 0)) errors.push({ sheet: SYNC_SHEETS.extras, line: 1, message: "صف العناوين غير صحيح — استخدم نموذج النظام" });
    else
      ex.slice(1).forEach((r, i) => {
        const line = i + 2;
        if (!r || isEmpty(r)) return;
        const S = SYNC_SHEETS.extras;
        const e = employeeOf(S, line, r[cCode], r[cName]);
        const date = cellDate(r[cDate]);
        const item = norm(r[cItem]);
        const t = cTime >= 0 ? cellNum(r[cTime]) : null;
        const bonus = cBonus >= 0 ? cellNum(r[cBonus]) : null;
        if (!date) return void errors.push({ sheet: S, line, message: "التاريخ غير صحيح — اكتبه بصيغة 01/12/2026" });
        if (!(EXTRA_ITEMS as readonly string[]).includes(item)) return void errors.push({ sheet: S, line, message: `البند: ${EXTRA_ITEMS.join(" أو ")}` });
        if (t === "bad" || bonus === "bad") return void errors.push({ sheet: S, line, message: "رقم غير صحيح في الوقت أو المبلغ" });
        if (item === "ساعات إضافية" && (!t || !isValidHM(t)))
          return void errors.push({ sheet: S, line, message: "الوقت الفعلي بصيغة ساعات.دقائق، مثل 2.30 (ساعتان ونصف)" });
        if (item === "مكافأة" && !bonus) return void errors.push({ sheet: S, line, message: "المكافأة تحتاج «مبلغ المكافأة»" });
        if (!e) return;
        if (!inService(e, date)) return void errors.push({ sheet: S, line, message: "التاريخ خارج مدة خدمة الموظف" });
        extras.push({
          employeeId: e.id, date, item,
          actualTime: item === "ساعات إضافية" ? (t as number) : null,
          bonusAmount: item === "مكافأة" ? (bonus as number) : null,
          notes: cNotes >= 0 ? norm(r[cNotes]) || null : null,
        });
      });
  }

  return {
    leaveDays: [...leaveMap.values()],
    extras,
    deductions,
    errors,
    sheets: { leaves: !!lv, extras: !!ex, deductions: !!dd },
  };
}

/**
 * مفتاح محتوى السطر (قبل التجزئة): السطران المتطابقان في الملف يأخذان رقمي تكرار مختلفين،
 * فتعديل سطر = حذف القديم وإضافة الجديد، والسطر الذي لم يتغير يبقى كما هو.
 */
export function contentKeys<T extends object>(kind: "x" | "d", rows: readonly T[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${kind}|${JSON.stringify(Object.values(r))}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}#${n}`;
  });
}
