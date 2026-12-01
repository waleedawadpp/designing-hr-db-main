"use client";
import { useActionState, useState, useTransition } from "react";
import { Cloud, RefreshCw } from "lucide-react";
import { saveOneDrive, syncNow, type OneDriveState } from "@/app/(app)/sync/actions";

export interface SyncStateView {
  url: string;
  enabled: boolean;
  minutes: number;
  lastAt: string | null;
  lastOk: boolean | null;
  lastMessage: string | null;
}

const field = "mt-1 w-full rounded border border-line px-3 py-2 text-sm focus:border-gold focus:outline-none";

export function OneDriveSettings({ state }: { state: SyncStateView }) {
  const [saved, save, saving] = useActionState<OneDriveState, FormData>(saveOneDrive, {});
  const [now, setNow] = useState<OneDriveState>({});
  const [syncing, start] = useTransition();
  const msg = now.error ?? now.message ?? saved.error ?? saved.message;
  const bad = !!(now.error ?? saved.error);
  return (
    <div className="rounded-lg border border-line bg-white p-4" data-testid="onedrive">
      <h2 className="mb-2 flex items-center gap-2 font-bold text-navy">
        <Cloud size={18} /> المزامنة التلقائية من OneDrive
      </h2>
      <ol className="mb-3 list-decimal space-y-0.5 pe-1 ps-5 text-xs text-slate-600">
        <li>نزّل النموذج وارفعه إلى OneDrive، وافتحه في Excel وأدخل فيه.</li>
        <li>في OneDrive: «مشاركة» ← «أي شخص لديه الرابط يمكنه العرض» ← «نسخ الرابط»، والصقه هنا.</li>
        <li>فعّل المزامنة: يقرأ الموقع الملف كل بضع دقائق ويطبّق التغييرات تلقائيًا.</li>
      </ol>
      <form action={save} className="grid gap-3 sm:grid-cols-6">
        <label className="block text-sm sm:col-span-4">
          رابط مشاركة الملف
          <input name="url" defaultValue={state.url} dir="ltr" placeholder="https://1drv.ms/x/…" className={field} aria-label="رابط OneDrive" />
        </label>
        <label className="block text-sm">
          كل (دقيقة)
          <input name="minutes" type="number" min={5} max={1440} defaultValue={state.minutes} className={field} />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={state.enabled} /> تفعيل
        </label>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-6">
          <button disabled={saving} className="rounded bg-navy px-4 py-1.5 text-sm text-white disabled:opacity-50">حفظ</button>
          <button
            type="button"
            disabled={syncing || !state.url}
            onClick={() => start(async () => setNow(await syncNow()))}
            className="flex items-center gap-1 rounded border border-navy px-4 py-1.5 text-sm text-navy disabled:opacity-50"
          >
            <RefreshCw size={15} className={syncing ? "animate-spin" : ""} /> {syncing ? "جاري المزامنة…" : "مزامنة الآن"}
          </button>
          {msg && <span className={`text-sm ${bad ? "text-[#B91C1C]" : "text-[#166534]"}`} role="status">{msg}</span>}
        </div>
      </form>
      {state.lastAt && (
        <div className={`mt-3 rounded px-3 py-2 text-xs ${state.lastOk ? "bg-[#DCFCE7] text-[#166534]" : "bg-[#FEE2E2] text-[#B91C1C]"}`} data-testid="onedrive-last">
          آخر مزامنة: {new Date(state.lastAt).toLocaleString("ar-OM", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Muscat" })} — {state.lastMessage}
        </div>
      )}
    </div>
  );
}
