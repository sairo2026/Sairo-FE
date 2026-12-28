import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import { OperatorMeSchema } from "../model/operator-me";

const id = z.int().positive();
export const invitationSchema = z
  .object({
    applicantUserId: id,
    staffUserId: id.optional(),
    officeName: z
      .string()
      .min(1)
      .max(100)
      .refine((value) => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value)),
  })
  .refine((v) => v.applicantUserId !== v.staffUserId);
const statusSchema = z
  .object({
    id,
    officeId: id.nullish(),
    officeName: invitationSchema.shape.officeName,
    expiresAt: z.iso.datetime({ offset: true }),
    internalTest: z.literal(true),
    status: z.enum(["INVITED", "EXPIRED", "PENDING_REVIEW", "APPROVED", "REJECTED"]),
  })
  .refine((v) => (v.status === "APPROVED") === (typeof v.officeId === "number"));
const pending = z
  .object({
    application: statusSchema.refine((v) => v.status === "PENDING_REVIEW"),
    applicantUserId: id,
    staffUserId: id.nullish().transform((value) => value ?? undefined),
  })
  .refine((v) => v.applicantUserId !== v.staffUserId);
const queueSchema = z
  .array(pending)
  .refine((items) => new Set(items.map((i) => i.application.id)).size === items.length);
export type ReviewItem = z.infer<typeof pending>;
export type Decision =
  | { kind: "invite"; target: z.infer<typeof invitationSchema> }
  | { kind: "approve" | "reject"; item: ReviewItem };
const base = "/api/ops/internal-test-office-applications";
function guarded(signal: AbortSignal) {
  return {
    signal,
    cache: "no-store",
    retry: false,
    skipStepUp: true,
    skipAuthEvents: true,
  } as const;
}
export async function readPending(operatorId: number, signal: AbortSignal) {
  const options = guarded(signal);
  const [me, items] = await Promise.all([
    apiFetch("/api/ops/me", { ...options, schema: OperatorMeSchema }),
    apiFetch(base, { ...options, schema: queueSchema }),
  ]);
  if (me.operatorId !== operatorId || !me.roles.includes("REVIEW"))
    throw new Error("Operator changed");
  return items;
}

export function isCurrent(decision: Decision, items: ReviewItem[]) {
  if (decision.kind === "invite") {
    const { applicantUserId, staffUserId } = decision.target;
    return !items.some((i) =>
      [i.applicantUserId, i.staffUserId].some(
        (n) => n === applicantUserId || (staffUserId !== undefined && n === staffUserId),
      ),
    );
  }
  const old = decision.item;
  return items.some(
    (i) =>
      i.application.id === old.application.id &&
      i.application.officeName === old.application.officeName &&
      i.application.expiresAt === old.application.expiresAt &&
      i.applicantUserId === old.applicantUserId &&
      i.staffUserId === old.staffUserId,
  );
}

export async function submitInternalDecision(decision: Decision, signal: AbortSignal) {
  const options = { ...guarded(signal), schema: statusSchema, method: "POST" } as const;
  if (decision.kind === "invite") {
    const result = await apiFetch("/api/ops/internal-test-office-invitations", {
      ...options,
      body: invitationSchema.parse(decision.target),
    });
    if (result.officeName !== decision.target.officeName) throw new Error("Invitation mismatch");
    return result;
  }
  const target = decision.item.application;
  const result = await apiFetch(`${base}/${target.id}/${decision.kind}`, options);
  if (
    result.id !== target.id ||
    result.officeName !== target.officeName ||
    result.status !== (decision.kind === "approve" ? "APPROVED" : "REJECTED")
  )
    throw new Error("Decision mismatch");
  return result;
}
