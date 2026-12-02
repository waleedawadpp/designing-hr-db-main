// تنزيل ملف Excel من رابط مشاركة OneDrive / SharePoint («أي شخص لديه الرابط يمكنه العرض»).
// نجرّب طرق التنزيل المعروفة لروابط المشاركة بالترتيب، ونقبل أول رد يكون ملف xlsx فعلًا.

export class DownloadError extends Error {}

const MS_HOSTS = /(^|\.)(1drv\.ms|onedrive\.live\.com|onedrive\.com|sharepoint\.com|live\.com)$/i;
const MAX_BYTES = 10 * 1024 * 1024;

/** رابط المشاركة ← معرّف Graph «u!…» (base64url بلا حشو) */
export function shareToken(url: string): string {
  return "u!" + Buffer.from(url, "utf8").toString("base64").replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");
}

/** روابط التنزيل المحتملة لرابط مشاركة، بالترتيب */
export function downloadCandidates(url: string): string[] {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new DownloadError("الرابط غير صحيح");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new DownloadError("الرابط غير صحيح");
  if (!MS_HOSTS.test(u.hostname)) return [u.toString()]; // رابط مباشر لملف
  const withDownload = new URL(u.toString());
  withDownload.searchParams.set("download", "1");
  return [
    `https://api.onedrive.com/v1.0/shares/${shareToken(u.toString())}/root/content`,
    withDownload.toString(),
    `https://graph.microsoft.com/v1.0/shares/${shareToken(u.toString())}/driveItem/content`,
  ];
}

/** ينزّل الملف ويتأكد أنه xlsx (أرشيف يبدأ بـ PK) */
export async function downloadSharedFile(url: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const tried: string[] = [];
  for (const c of downloadCandidates(url)) {
    try {
      const res = await fetchImpl(c, { redirect: "follow", signal: AbortSignal.timeout(30_000), headers: { "User-Agent": "hr-payroll-sync" } });
      if (!res.ok) {
        tried.push(`${res.status}`);
        continue;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) throw new DownloadError("حجم الملف أكبر من 10 ميغابايت");
      if (buf[0] === 0x50 && buf[1] === 0x4b) return buf;
      tried.push("ليس ملف Excel");
    } catch (e) {
      if (e instanceof DownloadError) throw e;
      tried.push("تعذّر الاتصال");
    }
  }
  throw new DownloadError(
    `تعذّر تنزيل الملف من الرابط (${tried.join("، ")}) — تأكد أن المشاركة «أي شخص لديه الرابط يمكنه العرض» وأن الرابط لملف Excel`,
  );
}
