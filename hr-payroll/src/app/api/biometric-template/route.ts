// نموذج Excel لسجل البصمات يقبله «استيراد البصمة»: رقم الموظف | الاسم | التاريخ | الوقت (سطر لكل بصمة).
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { todayISO } from "@/lib/utils";

export const dynamic = "force-dynamic";

const HEAD = { font: { bold: true, color: { argb: "FFFFFFFF" } }, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3864" } } } as const;

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 });
  const today = todayISO();
  const employees = (await prisma.employee.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] })).filter(
    (e) => !e.endDate || e.endDate >= today.slice(0, 8) + "01",
  );

  const wb = new ExcelJS.Workbook();

  // 1) ورقة البصمات (تُقرأ أول ورقة فقط عند الرفع)
  const ws = wb.addWorksheet("سجل البصمات", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "رقم الموظف", key: "code", width: 14 },
    { header: "الاسم", key: "name", width: 28 },
    { header: "التاريخ", key: "date", width: 14 },
    { header: "الوقت", key: "time", width: 10 },
  ];
  ws.getRow(1).eachCell((c) => Object.assign(c, HEAD));
  // كل الأعمدة نصية حتى يبقى التاريخ والوقت كما تُكتب (01/11/2026 و 08:05)
  for (let i = 1; i <= 4; i++) ws.getColumn(i).numFmt = "@";

  // 2) الموظفون: الأرقام والأسماء كما في النظام (للنسخ)
  const we = wb.addWorksheet("الموظفون", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  we.columns = [
    { header: "رقم الموظف", key: "code", width: 14 },
    { header: "الاسم", key: "name", width: 28 },
    { header: "رقم البصمة المحفوظ", key: "device", width: 20 },
  ];
  we.getRow(1).eachCell((c) => Object.assign(c, HEAD));
  for (const e of employees) we.addRow({ code: e.code, name: e.name, device: e.deviceId ?? "" });
  we.getColumn(1).numFmt = "@";

  // 3) التعليمات
  const wi = wb.addWorksheet("التعليمات", { views: [{ rightToLeft: true }] });
  wi.getColumn(1).width = 110;
  const ym = today.slice(0, 7);
  const [y, m] = ym.split("-");
  const lines = [
    "طريقة تعبئة نموذج البصمة",
    "",
    "1) املأ الورقة الأولى «سجل البصمات» فقط — سطر لكل بصمة (دخول أو خروج)، ولا تغيّر صف العناوين ولا ترتيب الأوراق.",
    "2) رقم الموظف: رقمه في النظام (ورقة «الموظفون») أو رقمه في جهاز البصمة. إن تركته فارغًا يُعرَّف الموظف باسمه، وتربطه في شاشة الاستيراد مرة واحدة.",
    `3) التاريخ: يوم/شهر/سنة، مثل 01/${m}/${y}  —  ويُقبل أيضًا 01-Nov-2026 أو ${y}-${m}-01.`,
    "4) الوقت: ساعة:دقيقة بنظام 24 ساعة، مثل 08:05 أو 17:30.",
    "5) أول بصمة في اليوم = دخول، وآخر بصمة = خروج (إن كانت بعد الدخول بنصف ساعة على الأقل). بصمة واحدة = دخول بلا خروج.",
    "6) احفظ الملف بصيغة Excel (.xlsx) ثم ارفعه من شاشة «استيراد البصمة»، وراجع المعاينة قبل الاعتماد.",
    "",
    "مثال:",
    `رقم الموظف: ${employees[0]?.code ?? "622001"}   الاسم: ${employees[0]?.name ?? "—"}   التاريخ: 01/${m}/${y}   الوقت: 08:05`,
    `رقم الموظف: ${employees[0]?.code ?? "622001"}   الاسم: ${employees[0]?.name ?? "—"}   التاريخ: 01/${m}/${y}   الوقت: 17:10`,
  ];
  lines.forEach((t, i) => {
    const c = wi.getCell(i + 1, 1);
    c.value = t;
    if (i === 0) c.font = { bold: true, size: 14 };
  });

  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      // اسم إنجليزي احتياطي للمتصفحات التي لا تقرأ filename* العربي
      "Content-Disposition": `attachment; filename="biometric-template.xlsx"; filename*=UTF-8''${encodeURIComponent("نموذج-البصمة.xlsx")}`,
    },
  });
}
