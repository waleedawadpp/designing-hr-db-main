// تطبيق خطة ملف «الإجازات والخصومات والإضافي» على القاعدة (باتجاه واحد: الملف ← الموقع).
// - السطور القادمة من الملف تحمل syncKey (بصمة محتواها)، وسطور الموقع اليدوية لا تُمس أبدًا.
// - السطر الجديد في الملف يُضاف، والسطر الذي اختفى منه يُحذف حذفًا منطقيًا، والمعدّل = حذف + إضافة.
// - الإجازات تُكتب رموز «إ / م» في سجل الحضور وتُحفظ في SyncedLeave لإزالتها إن حُذفت من الملف.
// - الأشهر المعتمدة لا تُغيَّر، وتُذكر في النتيجة.
import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "./db";
import { audit } from "./audit";
import { setAttendanceCode } from "./attendance-write";
import { closedMonths } from "./month-close";
import { getHolidays, getSettings } from "./report";
import { resyncTimeDay } from "./time-sync";
import { isWorkingInMonth } from "./payroll";
import { contentKeys, planExcelSync, SYNC_SHEETS, type SheetRows, type SyncError, type SyncPlan } from "./excel-sync";
import type { XBook } from "./xlsx-import";

type User = { email: string };

export interface SyncCounts { added: number; removed: number; unchanged: number }
export interface SyncResult {
  ok: boolean;
  errors: SyncError[];
  extras: SyncCounts;
  deductions: SyncCounts;
  leaves: SyncCounts;
  /** أشهر معتمدة فيها تغييرات لم تُطبَّق */
  skippedClosed: string[];
  dryRun: boolean;
}

const hash = (s: string) => "xl:" + createHash("sha256").update(s).digest("hex").slice(0, 40);
const zero = (): SyncCounts => ({ added: 0, removed: 0, unchanged: 0 });

/** أوراق الكتاب ← صفوف (الصف الأول عناوين) */
export function bookRows(book: XBook): Partial<Record<string, SheetRows>> {
  const out: Partial<Record<string, SheetRows>> = {};
  for (const name of Object.values(SYNC_SHEETS)) {
    const sh = book.sheets.get(name);
    if (!sh) continue;
    const rows: SheetRows = [];
    for (const [ref, v] of sh.cells) {
      const m = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!m) continue;
      const c = m[1].split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      (rows[Number(m[2]) - 1] ??= [])[c] = v;
    }
    out[name] = Array.from({ length: rows.length }, (_, i) => rows[i] ?? []);
  }
  return out;
}

export async function planFromBook(book: XBook): Promise<SyncPlan> {
  const [employees, settings, holidays] = await Promise.all([
    prisma.employee.findMany({ select: { id: true, code: true, name: true, hireDate: true, endDate: true, weeklyOff: true } }),
    getSettings(prisma),
    getHolidays(prisma),
  ]);
  return planExcelSync(bookRows(book), employees, { weeklyOffDay: settings.weeklyOffDay, holidays });
}

export async function applyExcelSync(plan: SyncPlan, user: User, opts: { dryRun?: boolean; source?: string } = {}): Promise<SyncResult> {
  const dryRun = !!opts.dryRun;
  const result: SyncResult = { ok: false, errors: plan.errors, extras: zero(), deductions: zero(), leaves: zero(), skippedClosed: [], dryRun };
  if (plan.errors.length) return result;
  const closed = new Set(await closedMonths(prisma));
  const skipped = new Set<string>();
  const isClosed = (date: string) => {
    const m = date.slice(0, 7);
    if (closed.has(m)) skipped.add(m);
    return closed.has(m);
  };
  const src = opts.source ?? "ملف Excel";

  // ── الإضافي والخصم: نفس الخوارزمية ──
  async function syncEntries(kind: "x" | "d") {
    const isExtra = kind === "x";
    const counts = isExtra ? result.extras : result.deductions;
    const rows: (SyncPlan["extras"][number] | SyncPlan["deductions"][number])[] = isExtra ? plan.extras : plan.deductions;
    const keys = contentKeys<object>(kind, rows).map(hash);
    const desired = new Map(keys.map((k, i) => [k, rows[i]]));
    const existing = isExtra
      ? await prisma.extraEntry.findMany({ where: { syncKey: { not: null } } })
      : await prisma.deductionEntry.findMany({ where: { syncKey: { not: null } } });
    const byKey = new Map(existing.map((e) => [e.syncKey!, e]));

    // المحذوف من الملف
    for (const e of existing) {
      if (e.deletedAt || desired.has(e.syncKey!)) continue;
      if (e.date && isClosed(e.date)) continue;
      counts.removed++;
      if (dryRun) continue;
      if (isExtra) await prisma.extraEntry.update({ where: { id: e.id }, data: { deletedAt: new Date() } });
      else await prisma.deductionEntry.update({ where: { id: e.id }, data: { deletedAt: new Date() } });
      await audit(user, "delete", isExtra ? "ExtraEntry" : "DeductionEntry", e.id, `حذف سطر لم يعد في ${src}`);
    }
    // الجديد أو العائد
    for (const [k, row] of desired) {
      const e = byKey.get(k);
      if (e && !e.deletedAt) {
        counts.unchanged++;
        continue;
      }
      if (isClosed(row.date)) continue;
      counts.added++;
      if (dryRun) continue;
      const data = { ...row, deletedAt: null };
      if (e) {
        if (isExtra) await prisma.extraEntry.update({ where: { id: e.id }, data });
        else await prisma.deductionEntry.update({ where: { id: e.id }, data });
        await audit(user, "update", isExtra ? "ExtraEntry" : "DeductionEntry", e.id, `إعادة سطر من ${src}`, undefined, data);
      } else {
        const created = isExtra
          ? await prisma.extraEntry.create({ data: { ...(row as SyncPlan["extras"][number]), syncKey: k } })
          : await prisma.deductionEntry.create({ data: { ...(row as SyncPlan["deductions"][number]), syncKey: k } });
        await audit(user, "create", isExtra ? "ExtraEntry" : "DeductionEntry", created.id, `${row.item} ${row.date} من ${src}`, undefined, row);
      }
    }
  }
  if (plan.sheets.extras) await syncEntries("x");
  if (plan.sheets.deductions) await syncEntries("d");

  // ── الإجازات ──
  if (plan.sheets.leaves) {
    const synced = await prisma.syncedLeave.findMany();
    const desired = new Map(plan.leaveDays.map((d) => [`${d.employeeId}|${d.date}`, d]));
    const employees = new Map((await prisma.employee.findMany()).map((e) => [e.id, e]));
    const rowCache = new Map<string, string | null>();

    async function monthRow(employeeId: string, month: string, create: boolean) {
      const key = `${employeeId}|${month}`;
      if (rowCache.has(key) && (rowCache.get(key) || !create)) return rowCache.get(key)!;
      const row = await prisma.attendanceMonth.findFirst({ where: { employeeId, month, dupSeq: 0 } });
      let id: string | null = row && !row.deletedAt ? row.id : null;
      const emp = employees.get(employeeId);
      if (!row && create && !dryRun && emp && isWorkingInMonth(emp, month)) {
        const created = await prisma.attendanceMonth.create({ data: { employeeId, month } });
        await audit(user, "create", "AttendanceMonth", created.id, `إضافة سطر ${emp.name} لشهر ${month} (${src})`);
        id = created.id;
      }
      rowCache.set(key, id);
      return id;
    }
    async function currentCode(monthId: string | null, date: string) {
      if (!monthId) return null;
      const d = await prisma.attendanceDay.findUnique({ where: { monthId_day: { monthId, day: Number(date.slice(8)) } } });
      return d?.code || null;
    }

    // أيام حُذفت من الملف: تُفرَّغ إن كان رمزها ما زال ما كتبته المزامنة
    for (const s of synced) {
      const k = `${s.employeeId}|${s.date}`;
      if (desired.get(k)?.code === s.code) continue;
      if (desired.has(k)) continue; // تغيّر النوع: يُعالج في الإضافة
      if (isClosed(s.date)) continue;
      result.leaves.removed++;
      if (dryRun) continue;
      const monthId = await monthRow(s.employeeId, s.date.slice(0, 7), false);
      if (monthId && (await currentCode(monthId, s.date)) === s.code) {
        await setAttendanceCode(monthId, Number(s.date.slice(8)), null, user);
        await resyncTimeDay(user, s.employeeId, s.date);
      }
      await prisma.syncedLeave.delete({ where: { employeeId_date: { employeeId: s.employeeId, date: s.date } } });
    }
    const syncedMap = new Map(synced.map((s) => [`${s.employeeId}|${s.date}`, s]));
    for (const [k, d] of desired) {
      const prev = syncedMap.get(k);
      if (isClosed(d.date)) continue;
      const monthId = await monthRow(d.employeeId, d.date.slice(0, 7), true);
      const cur = await currentCode(monthId, d.date);
      if (prev?.code === d.code && cur === d.code) {
        result.leaves.unchanged++;
        continue;
      }
      result.leaves.added++;
      if (dryRun || !monthId) continue;
      if (cur !== d.code) {
        await setAttendanceCode(monthId, Number(d.date.slice(8)), d.code, user);
        await resyncTimeDay(user, d.employeeId, d.date);
      }
      await prisma.syncedLeave.upsert({
        where: { employeeId_date: { employeeId: d.employeeId, date: d.date } },
        update: { code: d.code },
        create: { employeeId: d.employeeId, date: d.date, code: d.code },
      });
    }
  }

  result.skippedClosed = [...skipped].sort();
  result.ok = true;
  return result;
}
