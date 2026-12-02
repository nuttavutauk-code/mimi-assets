// ตรวจใบคืน (return / returnasset) ก่อนอนุมัติ
//
// ใบคืนจะสร้างแถวรับเข้า (balance 1) ใหม่ ถ้า Barcode ยังมีของอยู่ในระบบ (ใบยืม/ใบเบิกยังไม่ได้กดยืนยันขาออก)
// จะเกิดแถวมีของซ้อน 2 แถว แล้วตอน Picker กดยืนยันทีหลัง ขาออกจะไปลงแถวรับคืน → ของที่คืนแล้วกลายเป็น "ออกไปแล้ว"
import type { PrismaClient } from "@prisma/client";

export async function findReturnBarcodeErrors(
  prisma: Pick<PrismaClient, "assetTransactionHistory" | "securitySetTransaction">,
  assetBarcodes: string[],
  securityBarcodes: string[]
): Promise<string[]> {
  const errors: string[] = [];

  const all = [...assetBarcodes, ...securityBarcodes];
  const dup = [...new Set(all.filter((bc, i) => all.indexOf(bc) !== i))];
  for (const bc of dup) errors.push(`Barcode "${bc}" ซ้ำกันในใบคืน`);

  const check = async (barcodes: string[], table: "asset" | "security") => {
    for (const bc of new Set(barcodes)) {
      const args = { where: { barcode: bc }, orderBy: { id: "desc" as const }, select: { balance: true } };
      const latest =
        table === "security"
          ? await prisma.securitySetTransaction.findFirst(args)
          : await prisma.assetTransactionHistory.findFirst(args);
      // ไม่มีประวัติเลย (เช่น NOBC- หรือของที่ไม่เคยเข้าระบบ) → รับคืนได้
      if (latest && latest.balance === 1) {
        errors.push(
          `Barcode "${bc}" ยังมีของอยู่ในคลังตามระบบ (ยังไม่มีขาออก) - ถ้าเป็นของที่ยืม/เบิกไป ให้ Picker กดยืนยันใบยืม/ใบเบิกให้เสร็จก่อน แล้วค่อยอนุมัติใบคืน`
        );
      }
    }
  };
  await check(assetBarcodes, "asset");
  await check(securityBarcodes, "security");

  return errors;
}
