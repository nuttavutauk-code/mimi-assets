// ✅ รายชื่อ Asset ที่ต้องบันทึกลงตารางรอง (SecuritySetTransaction) แทนตารางหลัก (AssetTransactionHistory)
// ใช้ร่วมกันทุกหน้า Import — ถ้าเพิ่ม/เปลี่ยนชื่อรุ่น แก้ที่นี่ที่เดียว
export const SECURITY_SET_NAMES = [
  "CONTROLBOX 6 PORT (M-6000BS) with power cable",
  "CONTROLBOX 5 PORT (M-5000L) with power cable",
  "Security Type C Ver.7.1",
  "Security Type C Ver.7.0",
];

// เทียบแบบไม่สนตัวพิมพ์, ช่องว่างหัวท้าย, ช่องว่างซ้อน และ non-breaking space (เจอบ่อยเวลาคัดลอกจาก Excel/เว็บ)
const normalize = (s: string) => s.replace(/ /g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const NORMALIZED = new Set(SECURITY_SET_NAMES.map(normalize));

export const isSecuritySetAsset = (assetName: string): boolean => NORMALIZED.has(normalize(assetName));

// CONTROLBOX (มี Barcode รายตัว) เก็บใน SecuritySetTransaction — เทียบแบบไม่สนตัวพิมพ์
export const isControlboxName = (name: string | null | undefined): boolean => !!name && /controlbox/i.test(name);
