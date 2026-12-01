import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

// مزامنة Excel (الملف ← الموقع): نموذج ← تعبئة ← معاينة ← مزامنة ← إعادة بلا تغيير ← خطأ لا يطبّق شيئًا ← ملف فارغ يحذف الكل
// أكتوبر 2026: 20 الثلاثاء، 21 الأربعاء، 22 الخميس

async function upload(page: Page, wb: ExcelJS.Workbook, mode: "معاينة التغييرات" | "مزامنة") {
  await page.getByLabel("ملف الإجازات والخصومات والإضافي").setInputFiles({
    name: "الحركات.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await wb.xlsx.writeBuffer()),
  });
  await page.getByRole("button", { name: mode, exact: true }).click();
}

test("مزامنة Excel: الإجازات والخصومات والإضافي", async ({ page }) => {
  await page.goto("/login");
  await page.fill('input[name="email"]', "admin@example.com");
  await page.fill('input[name="password"]', "Admin@12345");
  await page.click("button");
  await page.waitForURL("/");
  await page.goto("/sync");

  const tpl = await (await page.request.get("/api/sync-template")).body();
  const load = async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as ExcelJS.Buffer);
    return wb;
  };
  const empty = await load();
  expect(empty.worksheets.map((w) => w.name)).toEqual(["الإجازات", "الخصومات", "الإضافي", "الموظفون", "التعليمات"]);
  const name = String(empty.getWorksheet("الموظفون")!.getCell("B3").value);
  expect(empty.getWorksheet("الموظفون")!.getCell("A3").value).toBe("622002");

  const wb = await load();
  wb.getWorksheet("الإجازات")!.addRow(["622002", name, "20/10/2026", "22/10/2026", "إجازة"]);
  wb.getWorksheet("الخصومات")!.addRow(["622002", name, "20/10/2026", "سلفة", "", 40]);
  wb.getWorksheet("الإضافي")!.addRow(["622002", name, "21/10/2026", "مكافأة", "", 15]);

  // معاينة: لا يُحفظ شيء
  await upload(page, wb, "معاينة التغييرات");
  await expect(page.getByTestId("sync-result")).toContainText("لم يُحفظ شيء");
  await expect(page.getByTestId("sync-add-الإجازات")).toHaveText("3");
  await expect(page.getByTestId("sync-add-الخصومات")).toHaveText("1");
  await expect(page.getByTestId("sync-add-الإضافي")).toHaveText("1");

  // مزامنة
  await upload(page, wb, "مزامنة");
  await expect(page.getByTestId("sync-result")).toContainText("✔ تمت مزامنة");

  // إعادة نفس الملف: لا تغيير
  await upload(page, wb, "معاينة التغييرات");
  await expect(page.getByTestId("sync-add-الإجازات")).toHaveText("0");
  await expect(page.getByTestId("sync-add-الخصومات")).toHaveText("0");

  await page.goto("/deductions?y=2026&m=10");
  const ded = page.getByTestId("entry-row").filter({ has: page.getByTestId("from-excel") });
  await expect(ded).toHaveCount(1);
  await expect(ded.getByTestId("entry-amount")).toHaveText("40.000");
  await page.goto("/extras?y=2026&m=10");
  await expect(page.getByTestId("entry-row").filter({ has: page.getByTestId("from-excel") }).getByTestId("entry-amount")).toHaveText("15.000");
  await page.goto("/attendance?month=2026-10");
  for (const d of [20, 21, 22]) await expect(page.getByRole("button", { name: `${name} يوم ${d}`, exact: true })).toHaveText("إ");

  // ملف فيه خطأ: لا يُطبَّق شيء
  await page.goto("/sync");
  const bad = await load();
  bad.getWorksheet("الخصومات")!.addRow(["999999", "", "20/10/2026", "سلفة", "", 40]);
  await upload(page, bad, "مزامنة");
  await expect(page.getByTestId("sync-errors")).toContainText("موظف غير موجود");
  await page.goto("/deductions?y=2026&m=10");
  await expect(page.getByTestId("entry-row").filter({ has: page.getByTestId("from-excel") })).toHaveCount(1);

  // الملف الفارغ (النموذج كما هو): يحذف كل ما جاء من الملف
  await page.goto("/sync");
  await upload(page, empty, "مزامنة");
  await expect(page.getByTestId("sync-remove-الإجازات")).toHaveText("3");
  await expect(page.getByTestId("sync-remove-الخصومات")).toHaveText("1");
  await expect(page.getByTestId("sync-remove-الإضافي")).toHaveText("1");
  await page.goto("/deductions?y=2026&m=10");
  await expect(page.getByTestId("entry-row").filter({ has: page.getByTestId("from-excel") })).toHaveCount(0);
  await page.goto("/attendance?month=2026-10");
  await expect(page.getByRole("button", { name: `${name} يوم 20`, exact: true })).not.toHaveText("إ");
});

test("المزامنة من رابط: مزامنة الآن، ولا تكرار، والملف الفارغ يحذف", async ({ page }) => {
  const http = await import("node:http");
  let file: Buffer = Buffer.alloc(0);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    res.end(file);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@example.com");
    await page.fill('input[name="password"]', "Admin@12345");
    await page.click("button");
    await page.waitForURL("/");

    const tpl = await (await page.request.get("/api/sync-template")).body();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as ExcelJS.Buffer);
    const empty = Buffer.from(await wb.xlsx.writeBuffer());
    wb.getWorksheet("الخصومات")!.addRow(["622003", "", "23/10/2026", "غرامة", "", 7]);
    file = Buffer.from(await wb.xlsx.writeBuffer());

    await page.goto("/sync");
    const od = page.getByTestId("onedrive");
    await od.getByLabel("رابط OneDrive").fill(`http://127.0.0.1:${port}/hr.xlsx`);
    await od.getByRole("button", { name: "حفظ" }).click();
    await expect(od.getByRole("status")).toHaveText("✔ حُفظت إعدادات المزامنة");
    await page.reload();
    await od.getByRole("button", { name: "مزامنة الآن" }).click();
    await expect(od.getByRole("status")).toHaveText("تمت المزامنة: الخصومات +1 −0");
    await od.getByRole("button", { name: "مزامنة الآن" }).click();
    await expect(od.getByRole("status")).toHaveText("تمت المزامنة — لا تغييرات");

    await page.goto("/deductions?y=2026&m=10");
    await expect(page.getByTestId("entry-row").filter({ has: page.getByTestId("from-excel") }).getByTestId("entry-amount")).toHaveText("7.000");

    // حذف السطر من الملف ← يُحذف من الموقع
    file = empty;
    await page.goto("/sync");
    await od.getByRole("button", { name: "مزامنة الآن" }).click();
    await expect(od.getByRole("status")).toHaveText("تمت المزامنة: الخصومات +0 −1");
    await page.reload();
    await expect(page.getByTestId("onedrive-last")).toContainText("الخصومات +0 −1");

    // إزالة الرابط
    await od.getByLabel("رابط OneDrive").fill("");
    await od.getByRole("button", { name: "حفظ" }).click();
    await expect(od.getByRole("status")).toHaveText("✔ حُفظت إعدادات المزامنة");
  } finally {
    server.close();
  }
});
