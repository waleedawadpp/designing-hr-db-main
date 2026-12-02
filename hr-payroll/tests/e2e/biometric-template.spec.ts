import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";

// نموذج البصمة: تنزيله ← تعبئته (رقم في سطر، واسم بلا رقم في سطر آخر) ← رفعه ← المعاينة تربط الموظفين تلقائيًا
test("نموذج البصمة: تنزيل، تعبئة، رفع، وربط تلقائي بالرقم والاسم", async ({ page }) => {
  await page.goto("/login");
  await page.fill('input[name="email"]', "admin@example.com");
  await page.fill('input[name="password"]', "Admin@12345");
  await page.click("button");
  await page.waitForURL("/");

  await page.goto("/biometric");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("biometric-template").click()]);
  // اسم الملف من Content-Disposition (متصفح الاختبار هنا يعرض «download» لكل التنزيلات، فنتحقق من الرأس مباشرة)
  const head = await page.request.get("/api/biometric-template");
  expect(head.headers()["content-disposition"]).toContain(encodeURIComponent("نموذج-البصمة.xlsx"));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(await download.path());
  expect(wb.worksheets.map((w) => w.name)).toEqual(["سجل البصمات", "الموظفون", "التعليمات"]);
  const sheet = wb.getWorksheet("سجل البصمات")!;
  expect(sheet.getRow(1).values).toEqual([undefined, "رقم الموظف", "الاسم", "التاريخ", "الوقت"]);
  const emps = wb.getWorksheet("الموظفون")!;
  expect(emps.getCell("A2").value).toBe("622001");
  const name1 = String(emps.getCell("B2").value);
  const name2 = String(emps.getCell("B3").value);

  // التعبئة: الموظف الأول برقمه، والثاني باسمه فقط (بلا رقم)، وبصمة مكررة
  sheet.addRow(["622001", name1, "02/12/2026", "08:00"]);
  sheet.addRow(["622001", name1, "02/12/2026", "17:30"]);
  sheet.addRow(["", name2, "03/12/2026", "07:45"]);
  sheet.addRow(["", name2, "03/12/2026", "07:46"]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());

  await page.getByLabel("ملف تقرير البصمة").setInputFiles({
    name: "بصمات.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: buf,
  });
  await page.getByRole("button", { name: "قراءة التقرير" }).click();
  await expect(page.getByLabel("الموظف لرقم 622001")).toBeVisible();
  await expect(page.getByLabel("الموظف لرقم 622001").locator("option:checked")).toHaveText(new RegExp(name1));
  await expect(page.getByLabel(`الموظف لرقم ${name2}`).locator("option:checked")).toHaveText(new RegExp(name2));
});
