// ตรวจข้อมูล Import (Legacy Excel) เทียบกับ AssetTransactionHistory ที่มีอยู่แล้ว
//
// ระบบใช้แถวที่ id มากที่สุดเป็นสถานะล่าสุดของ Barcode ถ้า import แถวที่เก่ากว่าข้อมูลในระบบ
// แถวเก่าจะได้ id ใหม่กว่าแล้วไปทับสถานะจริง (เช่น ของที่รับเข้าแล้วกลายเป็น "ออกไปแล้ว")
import type { PrismaClient } from "@prisma/client";

export interface ImportTx {
  rowNum: number;
  inStockDate: Date | null;
  outDate: Date | null;
}

// วันที่เป็น key "YYYY-MM-DD" (local time) สำหรับเทียบระดับวัน
export const dayKey = (d: Date | null): string => {
  if (!d) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// table: "asset" = AssetTransactionHistory (ตารางหลัก), "security" = SecuritySetTransaction (ตารางรอง)
export async function findImportConflicts(
  prisma: Pick<PrismaClient, "assetTransactionHistory" | "securitySetTransaction">,
  groups: Map<string, ImportTx[]>,
  table: "asset" | "security" = "asset"
): Promise<string[]> {
  const errors: string[] = [];

  const existingByBarcode = new Map<string, { inStockDate: Date | null; outDate: Date | null }[]>();
  const allBarcodes = [...groups.keys()];
  for (let i = 0; i < allBarcodes.length; i += 1000) {
    const args = {
      where: { barcode: { in: allBarcodes.slice(i, i + 1000) } },
      select: { barcode: true, inStockDate: true, outDate: true },
      orderBy: { id: "asc" as const },
    };
    const rows: { barcode: string | null; inStockDate: Date | null; outDate: Date | null }[] =
      table === "security"
        ? await prisma.securitySetTransaction.findMany(args)
        : await prisma.assetTransactionHistory.findMany(args);
    for (const r of rows) {
      if (!r.barcode) continue;
      if (!existingByBarcode.has(r.barcode)) existingByBarcode.set(r.barcode, []);
      existingByBarcode.get(r.barcode)!.push({ inStockDate: r.inStockDate, outDate: r.outDate });
    }
  }

  for (const [barcode, txs] of groups) {
    // แถวซ้ำกันเองภายในไฟล์
    const seenInFile = new Set<string>();
    for (const tx of txs) {
      const key = `${dayKey(tx.inStockDate)}|${dayKey(tx.outDate)}`;
      if (seenInFile.has(key)) {
        errors.push(`Row ${tx.rowNum}: Barcode "${barcode}" ซ้ำกับแถวอื่นในไฟล์ (In ${dayKey(tx.inStockDate)})`);
      }
      seenInFile.add(key);
    }

    const existing = existingByBarcode.get(barcode);
    if (!existing || existing.length === 0) continue;

    const existingKeys = new Set(existing.map((e) => `${dayKey(e.inStockDate)}|${dayKey(e.outDate)}`));
    const latestExistingIn = existing.reduce((max, e) => {
      const k = dayKey(e.inStockDate);
      return k > max ? k : max;
    }, "");
    const latestExisting = existing[existing.length - 1];

    for (const tx of txs) {
      const txIn = dayKey(tx.inStockDate);
      const key = `${txIn}|${dayKey(tx.outDate)}`;
      if (existingKeys.has(key)) {
        errors.push(`Row ${tx.rowNum}: Barcode "${barcode}" มีข้อมูลนี้ในระบบแล้ว (In ${txIn}) - ห้าม import ซ้ำ`);
      } else if (txIn <= latestExistingIn) {
        errors.push(
          `Row ${tx.rowNum}: Barcode "${barcode}" In ${txIn} เก่ากว่าหรือเท่ากับข้อมูลในระบบ (In ล่าสุด ${latestExistingIn}) - import แล้วจะทับสถานะปัจจุบัน`
        );
      } else if (!latestExisting.outDate) {
        errors.push(`Row ${tx.rowNum}: Barcode "${barcode}" ยังมีของอยู่ในระบบ (ยังไม่มีขาออก) - ไม่สามารถรับเข้าซ้ำได้`);
      }
    }
  }

  return errors;
}
