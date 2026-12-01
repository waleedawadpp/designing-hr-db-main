// يعمل عند بدء الخادم (Node.js فقط) — يُستورد من instrumentation.ts داخل شرط NEXT_RUNTIME
// حتى لا يدخل في حزمة Edge (التي لا تعرف node:crypto و node:path).
import { preferIpv4 } from "./lib/prefer-ipv4";
import { bootstrapDatabase } from "./lib/bootstrap";
import { startSyncScheduler } from "./lib/excel-sync-auto";

export async function startNode() {
  preferIpv4();
  try {
    await bootstrapDatabase();
  } catch (e) {
    console.error("✖ bootstrap:", e);
  }
  // المزامنة التلقائية لملف Excel من OneDrive (تعمل فقط إن فعّلها المدير من «مزامنة Excel»)
  try {
    startSyncScheduler();
  } catch (e) {
    console.error("✖ مزامنة OneDrive:", e);
  }
}
