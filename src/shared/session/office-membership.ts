import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";

export function canJoinAfterResigning(context: AuthContextResponse): boolean {
  return (
    context.accessCondition === "REMOVED" &&
    context.removalReason === "RESIGNED" &&
    context.officeId === null &&
    context.role === null
  );
}
