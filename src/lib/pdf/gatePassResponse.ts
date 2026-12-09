import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import type { Bill, GatePass } from "@/lib/types";
import { generateGatePassesPDF, gatePassInfoFromBill } from "@/lib/pdf/generator";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";

/** Who may print a gate pass: anyone who can print bills, see dispatch records or send goods. */
export const GATE_PASS_PRINT_PERMISSIONS = [
  ...new Set([...ROUTE_PERMISSIONS.billPdf, ...ROUTE_PERMISSIONS.operationsRead, ...ROUTE_PERMISSIONS.dispatch]),
];

/** Builds the gate pass PDF (no rates) for one or more gate passes of a bill and records who printed it. */
export async function gatePassPdfResponse(req: Request, gatePasses: GatePass[], bill: Bill | null) {
  const info = gatePassInfoFromBill(bill);
  const doc = generateGatePassesPDF(gatePasses.map((gatePass) => ({ gatePass, info })));
  const pdfBuffer = Buffer.from(doc.output("arraybuffer"));

  if (bill) {
    try {
      const actor = await getActorFromRequestAsync(req);
      await store.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "GATE_PASS_PDF_GENERATED",
        actionLabel: "Gate pass printed",
        actor,
        details: { summary: `Printed gate pass ${gatePasses.map((g) => g.gatePassNumber).join(", ")} for bill #${bill.billNumber}` },
      });
    } catch {
      // Printing must not fail because the history entry could not be written
    }
  }

  const name = gatePasses.length === 1 ? gatePasses[0].gatePassNumber : bill?.billNumber || "gate-pass";
  return new NextResponse(pdfBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Gate_Pass_${String(name).replace(/[^A-Za-z0-9_-]+/g, "_")}.pdf"`,
    },
  });
}
