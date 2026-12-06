import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const root = "/api/ops/launch-promotion-targets";
const offer = z.enum(["INTERVIEW", "OUTREACH"]);
const targetResponse = z.object({
  id: z.number().int().positive(),
  policyVersion: z.string(),
  offer,
  status: z.enum(["PROPOSED", "APPROVED"]),
  proposedAt: z.iso.datetime({ offset: true }),
  approvedAt: z.iso.datetime({ offset: true }).nullable(),
});

export const targetIdentity = z.object({
  registrationAuthority: z.string().trim().min(1).max(100),
  realEstateLicenseNumber: z.string().trim().min(1).max(30),
  offer,
  evidenceReference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/),
});
export type TargetIdentity = z.infer<typeof targetIdentity>;
export type LaunchPromotionTarget = z.infer<typeof targetResponse>;

export function readLaunchPromotionTarget(id: number) {
  return apiFetch(`${root}/${id}`, { schema: targetResponse, cache: "no-store" });
}

export type TargetSubmission = "propose" | "approve" | "reconfirm";

/** 제안, 별도 승인, 제안자 재확인은 같은 신원 정보를 보내고 경로만 다르다. */
export function submitLaunchPromotionTarget(
  body: TargetIdentity,
  submission: TargetSubmission,
  id?: number,
) {
  const path = submission === "propose" || id === undefined ? root : `${root}/${id}/${submission}`;
  return apiFetch(path, { method: "POST", body, schema: targetResponse });
}
