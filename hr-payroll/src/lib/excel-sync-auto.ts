// المزامنة التلقائية من OneDrive: كل دقيقة نتحقق إن حان موعد القراءة (حسب «كل كم دقيقة»)،
// فننزّل الملف من رابط المشاركة، وإن تغيّر عن آخر نسخة طُبّقت نطبّقه (الملف ← الموقع).
import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "./db";
import { loadBook } from "./xlsx-import";
import { applyExcelSync, planFromBook, type SyncResult } from "./excel-sync-apply";
import { DownloadError, downloadSharedFile } from "./onedrive";

export const SYNC_USER = { email: "مزامنة OneDrive" };

export async function getSyncState() {
  return prisma.excelSyncState.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}

export function summarize(r: SyncResult): string {
  if (r.errors.length) {
    const first = r.errors.slice(0, 3).map((e) => `${e.sheet} سطر ${e.line}: ${e.message}`).join(" | ");
    return `لم يُطبَّق شيء — ${r.errors.length} خطأ في الملف: ${first}`;
  }
  const part = (label: string, c: SyncResult["extras"]) => (c.added || c.removed ? `${label} +${c.added} −${c.removed}` : "");
  const changes = [part("الإجازات", r.leaves), part("الخصومات", r.deductions), part("الإضافي", r.extras)].filter(Boolean).join("، ");
  const closed = r.skippedClosed.length ? ` (أشهر معتمدة لم تُغيَّر: ${r.skippedClosed.join("، ")})` : "";
  return (changes ? `تمت المزامنة: ${changes}` : "تمت المزامنة — لا تغييرات") + closed;
}

let running = false;

/** ينزّل الملف ويطبّقه. force: يطبّق حتى لو لم يتغير الملف (زر «مزامنة الآن»). */
export async function runOneDriveSync(opts: { force?: boolean } = {}): Promise<{ ok: boolean; message: string; result?: SyncResult }> {
  if (running) return { ok: false, message: "مزامنة أخرى قيد التنفيذ — حاول بعد قليل" };
  running = true;
  try {
    const state = await getSyncState();
    if (!state.url) return { ok: false, message: "أدخل رابط ملف OneDrive أولًا" };
    let ok = false;
    let message: string;
    let hash = state.lastHash;
    let result: SyncResult | undefined;
    try {
      const bytes = await downloadSharedFile(state.url);
      const h = createHash("sha256").update(bytes).digest("hex");
      if (!opts.force && h === state.lastHash && state.lastOk) {
        ok = true;
        message = "لا تغيير في الملف منذ آخر مزامنة";
      } else {
        const plan = await planFromBook(await loadBook(bytes));
        if (!plan.sheets.leaves && !plan.sheets.deductions && !plan.sheets.extras) {
          message = "لم أجد أوراق «الإجازات» أو «الخصومات» أو «الإضافي» في الملف — استخدم نموذج النظام";
        } else {
          result = await applyExcelSync(plan, SYNC_USER, { source: "OneDrive" });
          ok = result.ok;
          message = summarize(result);
          if (ok) hash = h;
        }
      }
    } catch (e) {
      message = e instanceof DownloadError ? e.message : "تعذّرت قراءة الملف — تأكد أنه ملف Excel (.xlsx)";
    }
    await prisma.excelSyncState.update({ where: { id: 1 }, data: { lastAt: new Date(), lastOk: ok, lastMessage: message, lastHash: hash } });
    return { ok, message, result };
  } finally {
    running = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

/** يبدأ المؤقت مرة واحدة عند تشغيل الخادم */
export function startSyncScheduler() {
  if (timer) return;
  timer = setInterval(async () => {
    try {
      const s = await getSyncState();
      if (!s.enabled || !s.url) return;
      if (s.lastAt && Date.now() - s.lastAt.getTime() < s.minutes * 60_000 - 5_000) return;
      const r = await runOneDriveSync();
      console.log(`${r.ok ? "✔" : "✖"} مزامنة OneDrive: ${r.message}`);
    } catch (e) {
      console.error("✖ مزامنة OneDrive:", e);
    }
  }, 60_000);
  timer.unref?.();
}
