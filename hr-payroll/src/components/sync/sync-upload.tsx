"use client";
import { useActionState } from "react";
import { CheckCircle2, Download, Eye, RefreshCw } from "lucide-react";
import { syncUpload, type UploadState } from "@/app/(app)/sync/actions";
import type { SyncCounts } from "@/lib/excel-sync-apply";

function Counts({ label, c, unit }: { label: string; c: SyncCounts; unit: string }) {
  return (
    <tr className="border-t border-line">
      <td className="px-3 py-1.5 font-semibold">{label}</td>
      <td className="px-3 py-1.5 text-center text-[#166534]" data-testid={`sync-add-${label}`}>{c.added}</td>
      <td className="px-3 py-1.5 text-center text-[#B91C1C]" data-testid={`sync-remove-${label}`}>{c.removed}</td>
      <td className="px-3 py-1.5 text-center text-slate-500">{c.unchanged}</td>
      <td className="px-3 py-1.5 text-xs text-slate-500">{unit}</td>
    </tr>
  );
}

export function SyncUpload() {
  const [state, action, pending] = useActionState<UploadState, FormData>(syncUpload, {});
  const r = state.result;
  return (
    <div className="space-y-4">
      <form action={action} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-white p-4">
        <input type="file" name="file" accept=".xlsx" required className="text-sm" aria-label="ملف الإجازات والخصومات والإضافي" />
        <button name="mode" value="preview" disabled={pending} className="flex items-center gap-1 rounded border border-navy px-4 py-1.5 text-sm text-navy disabled:opacity-50">
          <Eye size={16} /> معاينة التغييرات
        </button>
        <button name="mode" value="apply" disabled={pending} className="flex items-center gap-1 rounded bg-navy px-4 py-1.5 text-sm text-white disabled:opacity-50">
          <RefreshCw size={16} color="#C9A227" /> {pending ? "جاري المزامنة…" : "مزامنة"}
        </button>
        <a href="/api/sync-template" className="ms-auto flex items-center gap-1 rounded border border-navy px-3 py-1.5 text-sm text-navy hover:bg-cream" data-testid="sync-template">
          <Download size={16} /> تنزيل النموذج (Excel)
        </a>
      </form>

      {state.error && (
        <div role="alert" className="rounded border border-[#B91C1C] bg-[#FEE2E2] px-3 py-2 text-sm font-semibold text-[#B91C1C]">{state.error}</div>
      )}

      {r && r.errors.length > 0 && (
        <div className="rounded-lg border border-[#B91C1C] bg-white" data-testid="sync-errors">
          <div className="border-b border-[#B91C1C] bg-[#FEE2E2] px-4 py-2 text-sm font-semibold text-[#B91C1C]">
            ✖ لم يُطبَّق شيء — صحّح {r.errors.length} خطأ في الملف ثم أعد المحاولة
          </div>
          <table className="w-full text-sm">
            <thead><tr className="bg-cream"><th className="px-3 py-1 text-right">الورقة</th><th className="px-3 py-1 text-right">السطر</th><th className="px-3 py-1 text-right">الخطأ</th></tr></thead>
            <tbody>
              {r.errors.slice(0, 200).map((e, i) => (
                <tr key={i} className="border-t border-line"><td className="px-3 py-1">{e.sheet}</td><td className="px-3 py-1">{e.line}</td><td className="px-3 py-1">{e.message}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {r && r.ok && (
        <div className="rounded-lg border border-line bg-white" data-testid="sync-result">
          <div className={`flex items-center gap-2 border-b border-line px-4 py-2 text-sm font-semibold ${r.dryRun ? "bg-cream text-navy" : "bg-[#DCFCE7] text-[#166534]"}`}>
            {r.dryRun ? <Eye size={16} /> : <CheckCircle2 size={16} />}
            {r.dryRun ? `معاينة «${state.fileName}» — لم يُحفظ شيء بعد. اضغط «مزامنة» للتطبيق.` : `✔ تمت مزامنة «${state.fileName}»`}
          </div>
          <table className="w-full text-sm">
            <thead><tr className="bg-cream"><th className="px-3 py-1 text-right" /><th className="px-3 py-1">إضافة</th><th className="px-3 py-1">حذف</th><th className="px-3 py-1">بلا تغيير</th><th /></tr></thead>
            <tbody>
              <Counts label="الإجازات" c={r.leaves} unit="يوم" />
              <Counts label="الخصومات" c={r.deductions} unit="سطر" />
              <Counts label="الإضافي" c={r.extras} unit="سطر" />
            </tbody>
          </table>
          {r.skippedClosed.length > 0 && (
            <div className="border-t border-line px-4 py-2 text-sm text-[#B45309]">⚠ تغييرات في أشهر معتمدة لم تُطبَّق: {r.skippedClosed.join("، ")} — أعد فتح الشهر من «الكشف الشهري» إن أردت تطبيقها.</div>
          )}
        </div>
      )}
    </div>
  );
}
