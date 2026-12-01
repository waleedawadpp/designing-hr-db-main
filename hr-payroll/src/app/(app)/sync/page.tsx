import { currentUser } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { SyncUpload } from "@/components/sync/sync-upload";
import { OneDriveSettings } from "@/components/sync/onedrive-settings";
import { getSyncState } from "@/lib/excel-sync-auto";

export const dynamic = "force-dynamic";

export default async function SyncPage() {
  const user = await currentUser();
  return (
    <div className="space-y-4">
      <PageHeader
        title="مزامنة Excel — الإجازات والخصومات والإضافي"
        hint="باتجاه واحد: الملف ← الموقع. السطر الجديد يُضاف، والمعدّل يُحدَّث، والمحذوف من الملف يُحذف من الموقع. ما تُدخله في الموقع يدويًا لا يتأثر."
      />
      {user?.role !== "admin" ? (
        <div className="rounded-lg border border-line bg-white p-4 text-sm">هذه الشاشة للمدير فقط.</div>
      ) : (
        <>
          <OneDriveSettings state={await syncStateView()} />
          <div>
            <h2 className="mb-2 font-bold text-navy">أو ارفع الملف يدويًا</h2>
            <SyncUpload />
          </div>
        </>
      )}
    </div>
  );
}

async function syncStateView() {
  const s = await getSyncState();
  return {
    url: s.url ?? "",
    enabled: s.enabled,
    minutes: s.minutes,
    lastAt: s.lastAt?.toISOString() ?? null,
    lastOk: s.lastOk,
    lastMessage: s.lastMessage,
  };
}
