import { describe, expect, it } from "vitest";
import { cellDate, contentKeys, planExcelSync, SYNC_SHEETS } from "@/lib/excel-sync";

const EMPS = [
  { id: "a", code: "622001", name: "فائز سرحان", hireDate: null, endDate: null },
  { id: "b", code: "622002", name: "عادل", hireDate: null, endDate: "2026-12-10", weeklyOff: "5,6" },
];
const OPTS = { weeklyOffDay: 5, holidays: new Set(["2026-12-03"]) };
const LH = ["رقم الموظف", "الاسم", "من تاريخ", "إلى تاريخ", "النوع", "ملاحظات"];
const DH = ["رقم الموظف", "الاسم", "التاريخ", "البند", "دقائق التأخير", "المبلغ", "ملاحظات"];
const XH = ["رقم الموظف", "الاسم", "التاريخ", "البند", "الوقت الفعلي", "مبلغ المكافأة", "ملاحظات"];

describe("قراءة التواريخ", () => {
  it("يوم/شهر/سنة، سنة-شهر-يوم، اسم الشهر، ورقم Excel", () => {
    expect(cellDate("05/12/2026")).toBe("2026-12-05");
    expect(cellDate("2026-12-05")).toBe("2026-12-05");
    expect(cellDate("05-Dec-2026")).toBe("2026-12-05");
    expect(cellDate(46361)).toBe("2026-12-05");
    expect(cellDate("31/11/2026")).toBeNull();
    expect(cellDate("أمس")).toBeNull();
  });
});

describe("خطة المزامنة", () => {
  it("الإجازات: كل يوم عمل في المدة، بلا العطلة الأسبوعية والرسمية وخارج الخدمة", () => {
    const p = planExcelSync(
      {
        [SYNC_SHEETS.leaves]: [
          LH,
          ["622001", "", "01/12/2026", "05/12/2026", "إجازة"], // 3 إجازة رسمية، 4 جمعة
          [null, "عادل", "09/12/2026", "12/12/2026", "مرضي"], // انتهت خدمته 10/12
          ["622001", "", "08/12/2026", "", ""], // يوم واحد، والنوع الافتراضي إجازة
        ],
      },
      EMPS,
      OPTS,
    );
    expect(p.errors).toEqual([]);
    expect(p.leaveDays.map((d) => `${d.employeeId} ${d.date} ${d.code}`)).toEqual([
      "a 2026-12-01 إ", "a 2026-12-02 إ", "a 2026-12-05 إ", "b 2026-12-09 م", "b 2026-12-10 م", "a 2026-12-08 إ",
    ]);
    expect(p.sheets).toEqual({ leaves: true, extras: false, deductions: false });
  });

  it("الخصومات والإضافي", () => {
    const p = planExcelSync(
      {
        [SYNC_SHEETS.deductions]: [DH, ["622001", "", "05/12/2026", "سلفة", "", 50, "مقدم"], [622001, "", "06/12/2026", "تأخير", 30]],
        [SYNC_SHEETS.extras]: [XH, ["622001", "", "05/12/2026", "ساعات إضافية", "2.30"], ["", "فائز سرحان", "06/12/2026", "مكافأة", "", 20]],
      },
      EMPS,
      OPTS,
    );
    expect(p.errors).toEqual([]);
    expect(p.deductions).toEqual([
      { employeeId: "a", date: "2026-12-05", item: "سلفة", lateMinutes: null, amount: 50, notes: "مقدم" },
      { employeeId: "a", date: "2026-12-06", item: "تأخير", lateMinutes: 30, amount: null, notes: null },
    ]);
    expect(p.extras).toEqual([
      { employeeId: "a", date: "2026-12-05", item: "ساعات إضافية", actualTime: 2.3, bonusAmount: null, notes: null },
      { employeeId: "a", date: "2026-12-06", item: "مكافأة", actualTime: null, bonusAmount: 20, notes: null },
    ]);
  });

  it("الأخطاء تذكر الورقة والسطر", () => {
    const p = planExcelSync(
      {
        [SYNC_SHEETS.deductions]: [DH, ["999", "", "05/12/2026", "سلفة", "", 50], ["622001", "", "05/12/2026", "تأخير"], ["622001", "", "غدًا", "سلفة", "", 5]],
        [SYNC_SHEETS.extras]: [XH, ["622001", "", "05/12/2026", "ساعات إضافية", "2.75"]],
        [SYNC_SHEETS.leaves]: [LH, ["622001", "", "05/12/2026", "01/12/2026", "إجازة"], ["622002", "", "20/12/2026", "", ""]],
      },
      EMPS,
      OPTS,
    );
    // إجازة عادل بعد انتهاء خدمته تُتخطى بلا خطأ (لا أيام تُكتب)
    expect(p.errors.map((e) => `${e.sheet}:${e.line}`).sort()).toEqual(
      ["الإجازات:2", "الخصومات:2", "الخصومات:3", "الخصومات:4", "الإضافي:2"].sort(),
    );
    expect(p.leaveDays).toEqual([]);
    expect(p.errors.find((e) => e.sheet === "الخصومات" && e.line === 2)?.message).toMatch(/موظف غير موجود/);
    expect(p.errors.find((e) => e.sheet === "الخصومات" && e.line === 3)?.message).toMatch(/دقائق التأخير/);
    expect(p.errors.find((e) => e.sheet === "الخصومات" && e.line === 4)?.message).toMatch(/التاريخ/);
    expect(p.errors.find((e) => e.sheet === "الإضافي")?.message).toMatch(/ساعات\.دقائق/);
    expect(p.errors.find((e) => e.sheet === "الإجازات" && e.line === 2)?.message).toMatch(/قبل/);
  });

  it("صف عناوين خاطئ", () => {
    const p = planExcelSync({ [SYNC_SHEETS.extras]: [["أ", "ب"]] }, EMPS, OPTS);
    expect(p.errors[0]).toMatchObject({ sheet: "الإضافي", line: 1 });
  });
});

describe("مفاتيح المحتوى", () => {
  it("السطور المتطابقة تأخذ أرقام تكرار مختلفة، والمفتاح ثابت لنفس المحتوى", () => {
    const r = { employeeId: "a", date: "2026-12-05", item: "سلفة" };
    const k = contentKeys("d", [r, { ...r }, { ...r, item: "غرامة" }]);
    expect(new Set(k).size).toBe(3);
    expect(contentKeys("d", [r])[0]).toBe(k[0]);
    expect(contentKeys("x", [r])[0]).not.toBe(k[0]);
  });
});
