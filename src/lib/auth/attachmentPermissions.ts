import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import type { AttachmentEntityType } from "@/lib/types/modules";

/** Who may see / add files on bills, e-way bills and purchases. */
export function attachmentPermissions(entityType: AttachmentEntityType, mode: "read" | "write"): string[] {
  if (entityType === "PURCHASE") {
    return mode === "read"
      ? [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage]
      : [...ROUTE_PERMISSIONS.purchaseManage];
  }
  return mode === "read"
    ? [...ROUTE_PERMISSIONS.billRead, ...ROUTE_PERMISSIONS.ewayRead]
    : [...ROUTE_PERMISSIONS.attachmentBillManage];
}
