import { describe, expect, it } from "vitest";
import { downloadCandidates, downloadSharedFile, shareToken } from "@/lib/onedrive";

describe("روابط مشاركة OneDrive", () => {
  it("ترميز رابط المشاركة (مثال توثيق Microsoft)", () => {
    expect(shareToken("https://onedrive.live.com/redir?resid=1231244193912!12&authKey=1201919!12921!1")).toBe(
      "u!aHR0cHM6Ly9vbmVkcml2ZS5saXZlLmNvbS9yZWRpcj9yZXNpZD0xMjMxMjQ0MTkzOTEyITEyJmF1dGhLZXk9MTIwMTkxOSExMjkyMSEx",
    );
  });
  it("روابط التنزيل المحتملة", () => {
    const c = downloadCandidates("https://1drv.ms/x/s!AbCdEf");
    expect(c[0]).toMatch(/^https:\/\/api\.onedrive\.com\/v1\.0\/shares\/u!/);
    expect(c[1]).toBe("https://1drv.ms/x/s!AbCdEf?download=1");
    expect(downloadCandidates("https://example.com/f.xlsx")).toEqual(["https://example.com/f.xlsx"]);
    expect(() => downloadCandidates("ليس رابطًا")).toThrow();
  });
  it("يقبل أول رد يكون ملف xlsx، ويرفض صفحات HTML", async () => {
    const calls: string[] = [];
    const fake = (async (u: string) => {
      calls.push(u);
      if (calls.length === 1) return new Response("no", { status: 401 });
      if (calls.length === 2) return new Response("<html>", { status: 200 });
      return new Response(new Uint8Array([0x50, 0x4b, 3, 4]), { status: 200 });
    }) as unknown as typeof fetch;
    const buf = await downloadSharedFile("https://1drv.ms/x/s!AbCdEf", fake);
    expect([...buf.slice(0, 2)]).toEqual([0x50, 0x4b]);
    expect(calls).toHaveLength(3);
    const never = (async () => new Response("x", { status: 403 })) as unknown as typeof fetch;
    await expect(downloadSharedFile("https://1drv.ms/x/s!AbCdEf", never)).rejects.toThrow(/أي شخص لديه الرابط/);
  });
});
