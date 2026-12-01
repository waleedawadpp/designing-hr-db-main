// نموذج Excel للمزامنة: الإجازات | الخصومات | الإضافي (+ الموظفون والتعليمات).
// يُملأ في OneDrive أو على الجهاز ثم يُرفع من «مزامنة Excel» (أو يُقرأ تلقائيًا من OneDrive).
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { DEDUCTION_ITEMS, EXTRA_ITEMS } from "@/lib/payroll";
import { SYNC_SHEETS } from "@/lib/excel-sync";
import { todayISO } from "@/lib/utils";

export const dynamic = "force-dynamic";

const HEAD = { font: { bold: true, color: { argb: "FFFFFFFF" } }, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3864" } } } as const;
const ROWS = 500;

function sheet(wb: ExcelJS.Workbook, name: string, cols: { header: string; width: number; text?: boolean; list?: readonly string[] }[]) {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  ws.columns = cols.map((c) => ({ header: c.header, width: c.width }));
  ws.getRow(1).eachCell((c) => Object.assign(c, HEAD));
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.text) col.numFmt = "@";
    if (c.list) {
      const dv: ExcelJS.DataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`"${c.list.join(",")}"`],
        showErrorMessage: true,
        errorTitle: "قيمة غير صحيحة",
        error: `اختر: ${c.list.join(" أو ")}`,
      };
      for (let r = 2; r <= ROWS; r++) ws.getCell(r, i + 1).dataValidation = dv;
    }
  });
  return ws;
}

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 });
  const today = todayISO();
  const employees = (await prisma.employee.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] })).filter(
    (e) => !e.endDate || e.endDate >= today.slice(0, 8) + "01",
  );

  const wb = new ExcelJS.Workbook();
  sheet(wb, SYNC_SHEETS.leaves, [
    { header: "رقم الموظف", width: 14, text: true },
    { header: "الاسم", width: 26 },
    { header: "من تاريخ", width: 13, text: true },
    { header: "إلى تاريخ", width: 13, text: true },
    { header: "النوع", width: 10, list: ["إجازة", "مرضي"] },
    { header: "ملاحظات", width: 30 },
  ]);
  sheet(wb, SYNC_SHEETS.deductions, [
    { header: "رقم الموظف", width: 14, text: true },
    { header: "الاسم", width: 26 },
    { header: "التاريخ", width: 13, text: true },
    { header: "البند", width: 12, list: DEDUCTION_ITEMS },
    { header: "دقائق التأخير", width: 13 },
    { header: "المبلغ", width: 12 },
    { header: "ملاحظات", width: 30 },
  ]);
  sheet(wb, SYNC_SHEETS.extras, [
    { header: "رقم الموظف", width: 14, text: true },
    { header: "الاسم", width: 26 },
    { header: "التاريخ", width: 13, text: true },
    { header: "البند", width: 14, list: EXTRA_ITEMS },
    { header: "الوقت الفعلي", width: 12, text: true },
    { header: "مبلغ المكافأة", width: 13 },
    { header: "ملاحظات", width: 30 },
  ]);

  const we = wb.addWorksheet("الموظفون", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  we.columns = [{ header: "رقم الموظف", width: 14 }, { header: "الاسم", width: 28 }];
  we.getRow(1).eachCell((c) => Object.assign(c, HEAD));
  we.getColumn(1).numFmt = "@";
  for (const e of employees) we.addRow([e.code, e.name]);

  const wi = wb.addWorksheet("التعليمات", { views: [{ rightToLeft: true }] });
  wi.getColumn(1).width = 120;
  const [y, m] = today.slice(0, 7).split("-");
  const ex = employees[0];
  [
    "طريقة تعبئة ملف الإجازات والخصومات والإضافي",
    "",
    "• لا تغيّر أسماء الأوراق ولا صف العناوين. سطر لكل حركة، والسطر الفارغ يُتجاهل.",
    "• رقم الموظف كما في ورقة «الموظفون» (أو اسمه كما هو تمامًا إن تركت الرقم فارغًا).",
    `• التواريخ بصيغة يوم/شهر/سنة، مثل 05/${m}/${y}.`,
    "",
    "الإجازات: من تاريخ – إلى تاريخ، والنوع «إجازة» أو «مرضي». تُكتب «إ» أو «م» في سجل الحضور لكل يوم عمل في المدة",
    "          (العطلة الأسبوعية والإجازات الرسمية تُتخطى). إجازة يوم واحد: اترك «إلى تاريخ» فارغًا.",
    "الخصومات: البند تأخير (مع دقائق التأخير) أو غرامة أو سلفة أو خصم آخر (مع المبلغ).",
    "الإضافي: البند «ساعات إضافية» مع الوقت الفعلي بصيغة ساعات.دقائق (2.30 = ساعتان ونصف)، أو «مكافأة» مع مبلغها.",
    "",
    "المزامنة باتجاه واحد (الملف ← الموقع):",
    "• السطر الجديد يُضاف للموقع، والسطر المعدّل يُحدَّث، والسطر المحذوف من الملف يُحذف من الموقع.",
    "• ما يُدخل في الموقع يدويًا لا يتأثر بالمزامنة.",
    "• إن كان في الملف أي خطأ لا يُطبَّق شيء، ويظهر السطر والخطأ في شاشة «مزامنة Excel».",
    "• الأشهر المعتمدة لا تتغير.",
    "",
    `مثال (الخصومات): ${ex?.code ?? "622001"} | ${ex?.name ?? "—"} | 05/${m}/${y} | سلفة | | 50`,
  ].forEach((t, i) => {
    const c = wi.getCell(i + 1, 1);
    c.value = t;
    if (i === 0) c.font = { bold: true, size: 14 };
  });

  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="hr-sync-template.xlsx"; filename*=UTF-8''${encodeURIComponent("نموذج-الإجازات-والخصومات-والإضافي.xlsx")}`,
    },
  });
}
