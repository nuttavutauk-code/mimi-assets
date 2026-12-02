import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma"; // ✅ ใช้ Singleton ป้องกันการสร้าง client ซ้ำ
import { requireAuth } from "@/lib/auth-helpers";

// 🔹 รองรับ GET /api/asset/searchByBarcode?query=A0&balanceFilter=0|1&warehouse=NEWLOOK&mcsCode=XXX
// balanceFilter: 
//   - 0 = แสดงเฉพาะ Barcode ที่มี Balance = 0 (ของออกไปแล้ว) → สำหรับ Return Asset, Shop to Shop
//   - 1 = แสดงเฉพาะ Barcode ที่มี Balance = 1 (ของอยู่ในโกดัง) → สำหรับ Transfer, Withdraw, Repair
//   - ไม่ส่ง = แสดงทั้งหมด (เหมือนเดิม)
// warehouse: filter ตาม warehouseIn ใน Transaction
// mcsCode: filter ตาม mcsCodeOut ใน Transaction (สำหรับ Shop to Shop)
export async function GET(req: Request) {
  try {
    // เช็ค Authentication
    const auth = await requireAuth();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(req.url);
    const query = (searchParams.get("query") || "").trim();
    const balanceFilter = searchParams.get("balanceFilter"); // "0" หรือ "1" หรือ null
    const warehouse = searchParams.get("warehouse"); // Vendor ของ User
    const mcsCode = searchParams.get("mcsCode"); // MCS Code ของ Shop ต้นทาง (สำหรับ Shop to Shop)
    const excludeAssigned = searchParams.get("excludeAssigned") === "true"; // ✅ exclude barcode ที่ admin assign แล้ว
    const assetName = (searchParams.get("assetName") || "").trim(); // ✅ filter ตามชื่อ asset (ตรงสเปก)
    const isSecuritySet = searchParams.get("isSecuritySet") === "true"; // ✅ CONTROLBOX/Security
    const includeSecurity = searchParams.get("includeSecurity") === "true"; // ✅ Transfer: รวม CONTROLBOX (SecuritySetTransaction) ด้วย
    const excludePickTaskId = searchParams.get("excludePickTaskId"); // ✅ ตอน edit-barcode: ไม่นับ task ตัวเองเป็น assigned

    // ✅ Helper: หา barcode ที่ถูก assign ค้างใน PickAssetTask อื่น
    const getAssignedBarcodes = async (): Promise<Set<string>> => {
        if (!excludeAssigned) return new Set();
        const assigned = await prisma.pickAssetTask.findMany({
            where: {
                barcode: { not: null },
                status: { notIn: ["completed", "cancelled"] },
                ...(excludePickTaskId ? { id: { not: Number(excludePickTaskId) } } : {}),
            },
            select: { barcode: true },
        });
        return new Set(assigned.map((t) => t.barcode!).filter(Boolean));
    };

    // ✅ ถ้ามี mcsCode → ค้นหา Barcode ที่อยู่ใน Shop นั้น (ไม่ต้องมี query)
    if (mcsCode) {
      // หา Barcode ทั้งหมดที่อยู่ใน Shop นี้ (Balance = 0 และ mcsCodeOut = mcsCode)
      const transactions = await prisma.assetTransactionHistory.findMany({
        where: {
          mcsCodeOut: mcsCode,
          balance: 0,
          ...(query ? { barcode: { startsWith: query, mode: "insensitive" } } : {}),
        },
        select: {
          barcode: true,
          assetName: true,
          size: true,
        },
        // ✅ distinct ที่ระดับ DB (DISTINCT ON) แทนการ take แถวดิบแล้ว dedupe ทีหลัง
        // เพื่อไม่ให้ barcode ที่ยังใช้งานได้จริงหลุดออกไปเมื่อมี transaction เก่าเกิน take
        orderBy: [{ barcode: "asc" }, { id: "desc" }],
        distinct: ["barcode"],
        take: 500,
      });

      const uniqueBarcodes = transactions.map((t) => ({ barcode: t.barcode, assetName: t.assetName, size: t.size }));

      return NextResponse.json({ assets: uniqueBarcodes.slice(0, 20) }, { status: 200 });
    }

    // ✅ isSecuritySet + balanceFilter=0 → CONTROLBOX ที่ออกไปแล้ว (balance=0) สำหรับ Return Asset
    if (isSecuritySet && balanceFilter === "0") {
      const secTransactions = await prisma.securitySetTransaction.findMany({
        where: {
          balance: 0,
          barcode: { not: null },
          ...(query ? { barcode: { startsWith: query, mode: "insensitive" } } : {}),
        },
        select: { barcode: true, assetName: true },
        orderBy: [{ barcode: "asc" }, { id: "desc" }],
        distinct: ["barcode"],
        take: 500,
      });

      const uniqueSec: { barcode: string; assetName: string; size: string | null }[] = [];
      for (const t of secTransactions) {
        if (!t.barcode) continue;
        uniqueSec.push({ barcode: t.barcode, assetName: t.assetName, size: null });
      }
      return NextResponse.json({ assets: uniqueSec.slice(0, 50) }, { status: 200 });
    }

    // ✅ ถ้ามี warehouse + balanceFilter=1 → ค้นหา Barcode ที่อยู่ในโกดังนั้น (ไม่ต้องมี query)
    if (warehouse && balanceFilter === "1") {
      // ✅ CONTROLBOX/Security → ดึงจาก SecuritySetTransaction แทน
      if (isSecuritySet) {
        const secTransactions = await prisma.securitySetTransaction.findMany({
          where: {
            warehouseIn: warehouse,
            balance: 1,
            barcode: { not: null },
            ...(assetName ? { assetName } : {}),
            ...(query ? { barcode: { startsWith: query, mode: "insensitive" } } : {}),
          },
          select: { barcode: true, assetName: true },
          orderBy: [{ barcode: "asc" }, { id: "desc" }],
          distinct: ["barcode"],
          take: 500,
        });

        const assignedSet = await getAssignedBarcodes();
        const uniqueSec: { barcode: string; assetName: string; size: string | null }[] = [];
        for (const t of secTransactions) {
          if (!t.barcode) continue;
          if (assignedSet.has(t.barcode)) continue;
          uniqueSec.push({ barcode: t.barcode, assetName: t.assetName, size: null });
        }
        return NextResponse.json({ assets: uniqueSec.slice(0, 50) }, { status: 200 });
      }

      const transactions = await prisma.assetTransactionHistory.findMany({
        where: {
          warehouseIn: warehouse,
          balance: 1,
          ...(assetName ? { assetName } : {}),
          ...(query ? { barcode: { startsWith: query, mode: "insensitive" } } : {}),
        },
        select: {
          barcode: true,
          assetName: true,
          size: true,
          grade: true,
        },
        orderBy: [{ barcode: "asc" }, { id: "desc" }],
        distinct: ["barcode"],
        take: 500,
      });

      const assignedSet = await getAssignedBarcodes();

      const uniqueBarcodes: { barcode: string; assetName: string; size: string | null; grade: string | null }[] = [];
      for (const t of transactions) {
        if (assignedSet.has(t.barcode)) continue;
        uniqueBarcodes.push({ barcode: t.barcode, assetName: t.assetName, size: t.size, grade: t.grade });
      }

      // ✅ Transfer: CONTROLBOX อยู่ใน SecuritySetTransaction → รวมผลค้นหาด้วย
      if (includeSecurity && query) {
        const secRows = await prisma.securitySetTransaction.findMany({
          where: {
            warehouseIn: warehouse,
            barcode: { startsWith: query, mode: "insensitive" },
          },
          select: { barcode: true, assetName: true, balance: true },
          orderBy: [{ barcode: "asc" }, { id: "desc" }],
          distinct: ["barcode"],
          take: 50,
        });
        for (const t of secRows) {
          if (!t.barcode || t.balance !== 1 || assignedSet.has(t.barcode)) continue;
          uniqueBarcodes.push({ barcode: t.barcode, assetName: t.assetName, size: null, grade: null });
        }
      }

      return NextResponse.json({ assets: uniqueBarcodes.slice(0, 50) }, { status: 200 });
    }

    // ✅ ถ้ามี balanceFilter=0 → ค้นหา Barcode ที่ออกไปแล้ว (สำหรับ Return Asset)
    if (balanceFilter === "0") {
      const transactions = await prisma.assetTransactionHistory.findMany({
        where: {
          balance: 0,
          ...(query ? { barcode: { startsWith: query, mode: "insensitive" } } : {}),
        },
        select: {
          barcode: true,
          assetName: true,
          size: true,
        },
        orderBy: [{ barcode: "asc" }, { id: "desc" }],
        distinct: ["barcode"],
        take: 500,
      });

      const uniqueBarcodes = transactions.map((t) => ({ barcode: t.barcode, assetName: t.assetName, size: t.size }));

      return NextResponse.json({ assets: uniqueBarcodes.slice(0, 20) }, { status: 200 });
    }

    // ✅ ถ้า query ว่าง และไม่มี filter พิเศษ → ไม่ต้อง query DB
    if (!query) {
      return NextResponse.json({ assets: [] }, { status: 200 });
    }

    // ✅ ใช้ startsWith เพื่อให้ใช้ index ได้เต็มที่
    const assets = await prisma.asset.findMany({
      where: {
        barcode: {
          startsWith: query,
          mode: "insensitive",
        },
      },
      select: {
        barcode: true,
        assetName: true,
        size: true,
      },
      orderBy: { barcode: "asc" },
      take: 50, // ดึงมากขึ้นเพราะจะ filter อีกที
    });

    // ✅ ถ้าไม่มี balanceFilter → คืนค่าทั้งหมด (เหมือนเดิม)
    if (balanceFilter === null || balanceFilter === undefined || balanceFilter === "") {
      return NextResponse.json({ assets: assets.slice(0, 20) }, { status: 200 });
    }

    // ✅ Filter ตาม Balance และ Warehouse
    const targetBalance = parseInt(balanceFilter);
    const filteredAssets: typeof assets = [];

    for (const asset of assets) {
      // หา Transaction ล่าสุดของ Barcode นี้
      const latestTransaction = await prisma.assetTransactionHistory.findFirst({
        where: { barcode: asset.barcode },
        orderBy: { id: "desc" },
        select: { balance: true, warehouseIn: true },
      });

      if (targetBalance === 1) {
        // Balance = 1: ของอยู่ในโกดัง
        // ✅ ต้องมี Transaction และ Balance = 1 และ warehouseIn ตรงกับ warehouse ที่ส่งมา
        if (latestTransaction && latestTransaction.balance === 1) {
          // ถ้าส่ง warehouse มา → filter ตาม warehouseIn
          if (warehouse) {
            if (latestTransaction.warehouseIn === warehouse) {
              filteredAssets.push(asset);
            }
          } else {
            // ไม่ส่ง warehouse → แสดงทั้งหมดที่ Balance = 1
            filteredAssets.push(asset);
          }
        }
      } else if (targetBalance === 0) {
        // Balance = 0: ของออกไปแล้ว
        // ต้องมี Transaction และ Balance = 0
        if (latestTransaction && latestTransaction.balance === 0) {
          filteredAssets.push(asset);
        }
      }

      // หยุดถ้าได้ครบ 20 แล้ว
      if (filteredAssets.length >= 20) break;
    }

    return NextResponse.json({ assets: filteredAssets }, { status: 200 });
  } catch (error) {
    console.error("Error in searchByBarcode:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
