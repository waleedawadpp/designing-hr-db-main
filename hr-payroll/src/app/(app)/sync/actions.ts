"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { loadBook } from "@/lib/xlsx-import";
import { applyExcelSync, planFromBook, type SyncResult } from "@/lib/excel-sync-apply";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSyncState, runOneDriveSync } from "@/lib/excel-sync-auto";
import { downloadCandidates, DownloadError } from "@/lib/onedrive";

export interface UploadState {
  error?: string;
  fileName?: string;
  result?: SyncResult;
}

const MAX_BYTES = 10 * 1024 * 1024;

/** يقرأ ملف الإجازات والخصومات والإضافي: «معاينة» تحسب التغييرات فقط، و«مزامنة» تطبّقها. */
export async function syncUpload(_prev: UploadState, form: FormData): Promise<UploadState> {
  const user = await requireAdmin();
  const file = form.get("file");
  const dryRun = form.get("mode") !== "apply";
  if (!(file instanceof File) || file.size === 0) return { error: "اختر ملف Excel" };
  if (file.size > MAX_BYTES) return { error: "حجم الملف أكبر من 10 ميغابايت" };
  const data = new Uint8Array(await file.arrayBuffer());
  if (data[0] !== 0x50 || data[1] !== 0x4b) return { error: "صيغة الملف غير مدعومة — احفظه بصيغة Excel (.xlsx)" };
  let plan;
  try {
    plan = await planFromBook(await loadBook(data));
  } catch {
    return { error: "تعذّرت قراءة الملف — تأكد أنه ملف Excel (.xlsx)" };
  }
  if (!plan.sheets.leaves && !plan.sheets.deductions && !plan.sheets.extras)
    return { error: "لم أجد أوراق «الإجازات» أو «الخصومات» أو «الإضافي» — استخدم نموذج النظام", fileName: file.name };
  const result = await applyExcelSync(plan, user, { dryRun, source: `ملف ${file.name}` });
  if (!dryRun && result.ok) revalidatePath("/", "layout");
  return { fileName: file.name, result };
}

export interface OneDriveState {
  ok?: boolean;
  error?: string;
  message?: string;
}

/** حفظ رابط OneDrive وتفعيل المزامنة التلقائية. */
export async function saveOneDrive(_prev: OneDriveState, form: FormData): Promise<OneDriveState> {
  const user = await requireAdmin();
  const url = String(form.get("url") ?? "").trim() || null;
  const enabled = form.get("enabled") === "on";
  const minutes = Number(form.get("minutes") ?? 10);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) return { error: "مدة المزامنة بين 5 و 1440 دقيقة" };
  if (url) {
    try {
      downloadCandidates(url);
    } catch (e) {
      return { error: e instanceof DownloadError ? e.message : "الرابط غير صحيح" };
    }
  }
  if (enabled && !url) return { error: "أدخل رابط الملف قبل تفعيل المزامنة" };
  const before = await getSyncState();
  const data = { url, enabled, minutes, ...(before.url !== url ? { lastHash: null } : {}) };
  await prisma.excelSyncState.update({ where: { id: 1 }, data });
  await audit(user, "update", "ExcelSyncState", "1", "إعدادات مزامنة OneDrive", { enabled: before.enabled, minutes: before.minutes, url: !!before.url }, { enabled, minutes, url: !!url });
  revalidatePath("/sync");
  return { ok: true, message: "✔ حُفظت إعدادات المزامنة" };
}

/** «مزامنة الآن»: ينزّل الملف من OneDrive ويطبّقه حتى لو لم يتغير. */
export async function syncNow(): Promise<OneDriveState> {
  await requireAdmin();
  const r = await runOneDriveSync({ force: true });
  revalidatePath("/", "layout");
  return r.ok ? { ok: true, message: r.message } : { error: r.message };
}
