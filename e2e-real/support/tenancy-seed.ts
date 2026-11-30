import type { Page } from "@playwright/test";
import { FRONT_ORIGIN } from "./env";
import { PNG_BYTES } from "./files";
import { PASSWORD } from "./flows";
import { xsrfHeaders } from "./ops";
import { sqlExec, sqlValue } from "./tenancy-db";

/**
 * Gives an office one real row of every resource kind the tenancy matrix addresses by id, so a
 * cross-office probe aims at a resource that exists instead of a made-up id. Everything goes
 * through the office's own API as its owner. A step that fails is recorded, not thrown, and the
 * matrix then reports the affected path variables as missing foreign ids.
 */

export type SeedInput = {
  label: string;
  officeId: number;
  ownerMembershipId: number;
  propertyId: number;
  customerId: number;
  coordinationId: number;
  /** The other office, used as the grantee of an apply grant that is revoked right away. */
  otherOfficeId: number;
  /** Public link tokens of this office; when given, one visit is driven to confirmation. */
  visit?: { customerToken: string; approverToken: string };
};

export type SeededOffice = {
  ids: Record<string, number>;
  log: string[];
};

function seoulDay(offsetDays: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );
}

export async function seedOffice(page: Page, input: SeedInput): Promise<SeededOffice> {
  const ids: Record<string, number> = {};
  const log: string[] = [];
  const api = async <T = Record<string, unknown>>(
    name: string,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T | null> => {
    const result = await page
      .evaluate(
        async ({ method, path, body, headers }) => {
          const xsrf = document.cookie
            .split("; ")
            .find((entry) => entry.startsWith("XSRF-TOKEN="))
            ?.split("=")[1];
          const response = await fetch(path, {
            method,
            credentials: "same-origin",
            headers: {
              ...(body === undefined ? {} : { "Content-Type": "application/json" }),
              ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
              ...headers,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          return { status: response.status, text: await response.text() };
        },
        { method, path, body, headers },
      )
      .catch((error: unknown) => ({ status: 0, text: String(error).slice(0, 200) }));
    const ok = result.status > 0 && result.status < 300;
    log.push(`${name}: ${result.status} ${ok ? "" : result.text.slice(0, 300)}`);
    if (!ok) return null;
    try {
      return (result.text ? JSON.parse(result.text) : {}) as T;
    } catch {
      return null;
    }
  };
  const upload = async (
    name: string,
    path: string,
    multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }>,
  ): Promise<Record<string, unknown> | null> => {
    const response = await page
      .context()
      .request.post(`${FRONT_ORIGIN}${path}`, {
        headers: await xsrfHeaders(page.context()),
        multipart,
        failOnStatusCode: false,
        timeout: 60_000,
        maxRetries: 2,
      })
      .catch((error: unknown) => {
        log.push(`${name}: no response ${String(error).slice(0, 120)}`);
        return null;
      });
    if (!response) return null;
    const text = await response.text();
    log.push(`${name}: ${response.status()} ${response.ok() ? "" : text.slice(0, 300)}`);
    if (!response.ok()) return null;
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  const idOf = (value: Record<string, unknown> | null, ...keys: string[]) => {
    for (const key of keys) {
      const v = value?.[key];
      if (typeof v === "number") return v;
    }
    return undefined;
  };
  const remember = (key: string, value: number | undefined) => {
    if (value !== undefined) ids[key] = value;
  };
  const png = { name: "seed.png", mimeType: "image/png", buffer: PNG_BYTES };
  const { label, propertyId, customerId, coordinationId } = input;

  // property side
  const category = await api("category", "POST", "/api/property-categories", {
    name: `${label}창고`,
  });
  remember("categoryId", idOf(category, "categoryId", "id"));
  if (ids.categoryId) {
    const field = await api("field", "POST", `/api/property-categories/${ids.categoryId}/fields`, {
      fieldName: `${label}항목`,
      fieldType: "TEXT",
    });
    remember("fieldDefinitionId", idOf(field, "fieldDefinitionId", "id"));
  }
  const offer = await api("offer", "POST", `/api/properties/${propertyId}/offers`, {
    dealType: "SALE",
    salePrice: 300_000_000,
  });
  remember("offerId", idOf(offer, "offerId", "id"));
  const photo = await upload("photo", `/api/properties/${propertyId}/photos`, {
    description: `${label} 사진`,
    file: png,
  });
  remember("photoId", idOf(photo, "photoId", "id"));

  // customer side
  const consultation = await api(
    "consultation",
    "POST",
    `/api/customers/${customerId}/consultations`,
    {
      occurredAt: `${seoulDay(0)}T09:00:00+09:00`,
      content: `${label} 상담`,
      consultationType: "FOLLOWUP",
    },
  );
  remember("consultationId", idOf(consultation, "consultationId", "id"));
  const occupant = await api(
    "ownerOccupant",
    "POST",
    `/api/properties/${propertyId}/owner-occupants`,
    {
      customerId,
      role: "OWNER",
      startDate: seoulDay(0),
    },
  );
  remember("linkId", idOf(occupant, "linkId", "id"));
  const interest = await api(
    "interest",
    "POST",
    `/api/customers/${customerId}/property-interests`,
    { propertyId, startDate: seoulDay(0) },
  );
  remember("interestId", idOf(interest, "interestId", "id"));
  const condition = await api(
    "demandCondition",
    "POST",
    `/api/customers/${customerId}/demand-conditions`,
    { dealType: "SALE" },
  );
  remember("conditionId", idOf(condition, "conditionId", "id"));

  // work and office side
  const task = await api("task", "POST", "/api/tasks", {
    title: `${label} 업무`,
    assigneeMembershipId: input.ownerMembershipId,
    dueDate: seoulDay(3),
  });
  remember("taskId", idOf(task, "taskId", "id"));
  const inquiry = await api("supportInquiry", "POST", "/api/support-inquiries", {
    category: "BUG",
    content: `${label} 문의`,
  });
  remember("inquiryId", idOf(inquiry, "inquiryId", "id"));
  if (ids.inquiryId) {
    const attachment = await upload(
      "supportAttachment",
      `/api/support-inquiries/${ids.inquiryId}/attachments`,
      { file: png },
    );
    remember("attachmentId", idOf(attachment, "attachmentId", "id"));
  }
  const officeVersion = Number(sqlValue(`select version from office where id = ${input.officeId}`));
  const roster = await api(
    "roster",
    "POST",
    "/api/offices/current/employment-roster",
    {
      personName: `${label}명부`,
      legalQualification: "AGENT",
      employmentStartDate: "2026-01-01",
      confirmationSource: "MANUAL_ENTRY",
    },
    { "If-Match": `"${officeVersion}"` },
  );
  remember("rosterId", idOf(roster, "rosterId", "id"));

  // migration: one plain batch and one linked to a paid support request
  const csv = {
    name: "seed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`이름,연락처\n${label}이전고객,010-1234-5678\n`, "utf-8"),
  };
  const batch = await upload("importBatch", "/api/import-batches", {
    targetType: "CUSTOMER",
    file: csv,
  });
  remember("batchId", idOf(batch, "batchId", "id"));
  const supportBatch = await upload("importSupportBatch", "/api/import-batches", {
    targetType: "CUSTOMER",
    file: csv,
  });
  const supportBatchId = idOf(supportBatch, "batchId", "id");
  if (supportBatchId) {
    const support = await api("importSupport", "POST", "/api/import-support-requests", {
      importBatchId: supportBatchId,
      sourceSystem: "excel",
      estimatedRowCount: 1,
    });
    remember("importSupportRequestId", idOf(support, "requestId", "id"));
  }

  const privacy = await api("privacyRequest", "POST", "/api/privacy-requests", {
    requestType: "ACCESS",
    content: `${label} 열람 요청`,
  });
  remember("privacyRequestId", idOf(privacy, "requestId", "id"));
  // An owner transfer to the office's agent, withdrawn at once so the office keeps its owner.
  const agentUserId = Number(
    sqlValue(
      `select user_id from office_membership where office_id = ${input.officeId} and role = 'AGENT' and status = 'APPROVED' order by id limit 1`,
    ) ?? 0,
  );
  if (agentUserId) {
    await api("stepUp", "POST", "/api/auth/step-up/password", { password: PASSWORD });
    const transfer = await api("ownerTransfer", "POST", "/api/offices/current/owner-transfer", {
      toUserId: agentUserId,
    });
    const transferId = idOf(transfer, "transferId", "id");
    remember("transferId", transferId);
    if (transferId)
      await api("ownerTransferWithdraw", "POST", `/api/owner-transfers/${transferId}/withdraw`);
  }

  // a signed contract with a document, a fee and a payment schedule
  const contract = await api("signedContract", "POST", `/api/properties/${propertyId}/contracts`, {
    dealType: "SALE",
    managingMembershipId: input.ownerMembershipId,
    signedDate: seoulDay(0),
    salePrice: 500_000_000,
    balanceDueDatePendingReason: "잔금일 협의 중",
    sellerLandlordParties: [{ name: `${label}매도인`, phone: "010-2222-3333" }],
    buyerTenantParties: [{ name: `${label}매수인`, phone: "010-4444-5555", customerId }],
  });
  const signedId = idOf(contract, "contractId");
  remember("signedContractId", signedId);
  if (signedId) {
    const sellerPartyId = Number(
      sqlValue(
        `select id from contract_party where contract_id = ${signedId} order by id limit 1`,
      ) ?? 0,
    );
    const fee = await api("contractFee", "POST", `/api/contracts/${signedId}/fees`, {
      payerType: "SELLER_LANDLORD",
      payerPartyId: sellerPartyId,
      agreedFeeAmount: 1_000_000,
      vatIncluded: true,
      supplyAmount: 909_091,
      taxAmount: 90_909,
      totalAmount: 1_000_000,
      billedAt: `${seoulDay(0)}T09:00:00+09:00`,
    });
    remember("feeId", idOf(fee, "feeId"));
    const schedule = await api(
      "paymentSchedule",
      "POST",
      `/api/contracts/${signedId}/payment-schedules`,
      {
        installmentType: "DEPOSIT",
        sequenceNo: 1,
        scheduledDate: seoulDay(0),
        scheduledAmount: 50_000_000,
      },
    );
    remember("scheduleId", idOf(schedule, "scheduleId"));
    const revisionId = sqlValue(
      `select id from contract_revision where contract_id = ${signedId} order by id desc limit 1`,
    );
    if (revisionId) {
      const document = await upload("contractDocument", `/api/contracts/${signedId}/documents`, {
        contractRevisionId: revisionId,
        documentType: "SALES_CONTRACT",
        writtenDate: seoulDay(0),
        deliveredDate: seoulDay(0),
        piiReviewed: "true",
        file: png,
      });
      remember("documentId", idOf(document, "documentId"));
    }
  }

  // A signed lease ending within 90 days gets a D-90 follow-up task (ContractSupport.syncFollowups).
  const lease = await api("leaseContract", "POST", `/api/properties/${propertyId}/contracts`, {
    dealType: "JEONSE",
    managingMembershipId: input.ownerMembershipId,
    signedDate: seoulDay(0),
    depositAmount: 300_000_000,
    leaseStartDate: seoulDay(-300),
    leaseEndDate: seoulDay(60),
    balanceDueDatePendingReason: "잔금일 협의 중",
    sellerLandlordParties: [{ name: `${label}임대인`, phone: "010-2222-3333" }],
    buyerTenantParties: [{ name: `${label}임차인`, phone: "010-4444-5555", customerId }],
  });
  const leaseId = idOf(lease, "contractId");
  if (leaseId)
    remember(
      "followupTaskId",
      Number(
        sqlValue(
          `select id from contract_followup_task where contract_id = ${leaseId} order by id limit 1`,
        ) ?? 0,
      ) || undefined,
    );

  // visit: an apply grant to the other office, revoked at once so it grants nothing
  const approvalId = Number(
    sqlValue(
      `select id from property_access_approval where property_id = ${propertyId} order by id desc limit 1`,
    ),
  );
  if (approvalId) {
    const grant = await api(
      "applyGrant",
      "POST",
      `/api/properties/${propertyId}/access-approvals/${approvalId}/apply-grants`,
      { granteeOfficeId: input.otherOfficeId },
    );
    const grantId = idOf(grant, "grantId", "id");
    remember("grantId", grantId);
    if (grantId)
      await api(
        "applyGrantRevoke",
        "POST",
        `/api/properties/${propertyId}/access-approvals/${approvalId}/apply-grants/${grantId}/revoke`,
        { reason: `${label} 시험 회수` },
      );
  }
  remember("coordinationId", coordinationId);
  if (input.visit) await seedVisit(page, input, ids, log);
  return { ids, log };
}

/**
 * Drives one coordination to a confirmed visit through the public links and the staff API: the
 * approver sets conditions, the customer submits times, staff requests a visit and the approver
 * selects it. That yields a visit request, its notices, a schedule item and a preferred broker.
 * An approver's review is only accepted after the visit has happened, so the review row is placed
 * directly in the database from the confirmed item's own keys.
 */
async function seedVisit(page: Page, input: SeedInput, ids: Record<string, number>, log: string[]) {
  const visit = input.visit;
  if (!visit) return;
  const request = page.context().request;
  const call = async (name: string, method: string, path: string, body: unknown, headers = {}) => {
    const response = await request
      .fetch(`${FRONT_ORIGIN}${path}`, {
        method,
        headers: {
          ...(await xsrfHeaders(page.context())),
          "Content-Type": "application/json",
          ...headers,
        },
        data: body,
        failOnStatusCode: false,
        timeout: 60_000,
        maxRetries: 2,
      })
      .catch((error: unknown) => {
        log.push(`${name}: no response ${String(error).slice(0, 120)}`);
        return null;
      });
    if (!response) return null;
    const text = await response.text();
    log.push(`${name}: ${response.status()} ${response.ok() ? "" : text.slice(0, 300)}`);
    if (!response.ok()) return null;
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  const at = (offset: number, time: string) => `${seoulDay(offset)}T${time}:00+09:00`;
  await call(
    "visitApproverConditions",
    "PUT",
    `/api/public/approver-property-links/${visit.approverToken}/conditions`,
    {
      appliesFrom: at(0, "00:00"),
      appliesUntil: at(30, "23:00"),
      windows: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        windowType: "WEEKDAY",
        weekday,
        startsTime: "09:00",
        endsTime: "20:00",
        isException: false,
      })),
      impactAcknowledged: false,
      acknowledgedNoticeVersion: "1.0",
    },
    { "Idempotency-Key": `seed-${Date.now()}-c` },
  );
  await call(
    "visitCustomerTimes",
    "POST",
    `/api/public/customer-visit-links/${visit.customerToken}/available-times`,
    {
      acknowledgedNoticeVersion: "1.0",
      timeSlots: [{ startsAt: at(2, "10:00"), endsAt: at(2, "12:00") }],
    },
    { "Idempotency-Key": `seed-${Date.now()}-t` },
  );
  const candidateId = Number(
    sqlValue(
      `select id from visit_candidate_property where coordination_id = ${input.coordinationId} order by id limit 1`,
    ),
  );
  // Composing the schedule opens the coordination for visit requests.
  const coordinationVersion =
    sqlValue(`select version from visit_coordination where id = ${input.coordinationId}`) ?? "1";
  await call(
    "visitSchedule",
    "PUT",
    `/api/visit-coordinations/${input.coordinationId}/schedule`,
    {
      items: [
        {
          candidatePropertyId: candidateId,
          sortOrder: 1,
          visitDurationMinutes: 30,
          travelDurationMinutes: 0,
        },
      ],
    },
    { "If-Match": `"${coordinationVersion}"` },
  );
  const requested = await call(
    "visitRequest",
    "POST",
    `/api/visit-coordinations/${input.coordinationId}/visit-requests`,
    {
      candidatePropertyId: candidateId,
      requestedStartAt: at(2, "10:00"),
      requestedEndAt: at(2, "10:30"),
      expectedDurationMinutes: 30,
    },
  );
  const requestId = Number(
    requested?.requestId ??
      sqlValue(
        `select id from visit_request where coordination_id = ${input.coordinationId} order by id desc limit 1`,
      ) ??
      0,
  );
  if (!requestId) return;
  ids.visitRequestId = requestId;
  const version = sqlValue(`select version from visit_request where id = ${requestId}`) ?? "1";
  await call(
    "visitSelect",
    "POST",
    `/api/public/approver-property-links/${visit.approverToken}/visit-requests/${requestId}/select`,
    { comparedRequestIds: [requestId], acknowledgedNoticeVersion: "1.0" },
    { "If-Match": `"${version}"`, "Idempotency-Key": `seed-${Date.now()}-s` },
  );
  await call(
    "visitPreferredBroker",
    "POST",
    `/api/public/approver-property-links/${visit.approverToken}/preferred-brokers`,
    { sourceRequestId: requestId, acknowledgedNoticeVersion: "1.0" },
  );
  const itemId = Number(
    sqlValue(
      `select id from visit_schedule_item where confirmed_request_id = ${requestId} order by id limit 1`,
    ) ?? 0,
  );
  if (!itemId) {
    log.push("visitReview: skipped, no confirmed schedule item");
    return;
  }
  ids.scheduleItemId = itemId;
  try {
    const reviewId = sqlExec(
      `insert into visit_review (schedule_item_id, request_id, approval_id, reviewed_membership_id, reviewed_office_id, approver_link_id, punctuality, advance_contact, as_requested, review_deadline_at)
       select i.id, r.id, r.approval_id, r.applicant_membership_id, r.applicant_office_id, l.id, 'YES', 'YES', 'YES', now() + interval '14 days'
       from visit_schedule_item i join visit_request r on r.id = i.confirmed_request_id
       join visit_approver_property_link l on l.approval_id = r.approval_id
       where i.id = ${itemId} order by l.id desc limit 1 returning id`,
    )
      .split(/\r?\n/)[0]
      ?.trim();
    ids.reviewId = Number(reviewId);
    log.push(`visitReview: inserted ${reviewId}`);
  } catch (error) {
    log.push(`visitReview: ${String(error).slice(0, 300)}`);
  }
}
