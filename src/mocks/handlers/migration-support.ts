import { http, HttpResponse } from "msw";
import type {
  ExportAllowedTablesResponse,
  ExportResultResponse,
} from "@/lib/api/contracts/migration.schema";
import type {
  ExportDetailWire,
  ExportListWire,
  ExportSchedule,
  ExportScheduleInput,
} from "@/features/migration/api/export-options.api";
import type { ImportSupportDetail } from "@/features/migration/api/wire";
import { errorResponse, mockErrors } from "../error-responses";
import { migrationState } from "./migration";
import { isMockWorkFeatureOn } from "./work-features";

const NOW = "2026-11-10T09:00:00+09:00";

export const MOCK_EXPORT_TABLES = [
  { code: "PROPERTY", label: "매물" },
  { code: "CUSTOMER", label: "고객" },
  { code: "CONTRACT", label: "계약" },
  { code: "FEE", label: "수수료" },
  { code: "PAYMENT", label: "잔금·지급" },
  { code: "TASK", label: "업무" },
  { code: "VISIT", label: "방문" },
];

type MockExport = ExportResultResponse & {
  scope: string;
  createdAt: string;
  polls: number;
  tables?: string[] | null;
  from?: string | null;
  to?: string | null;
  retriedAs?: number;
  scheduled?: boolean;
  events?: Array<{ action: string; actorMembershipId: number | null; occurredAt: string }>;
};

export type MockSupportState = {
  requests: ImportSupportDetail[];
  nextRequestId: number;
  exports: MockExport[];
  schedule: ExportSchedule;
  nextExportId: number;
  exportPolicy: string[];
  stepUpValid: boolean;
};

export function buildMockSupportRequest(
  overrides: Partial<ImportSupportDetail> = {},
): ImportSupportDetail {
  return {
    requestId: 401,
    importBatchId: 302,
    sourceSystem: "양셀-2026",
    estimatedRowCount: 3000,
    quoteAmount: null,
    paymentOrderId: null,
    paymentAmount: null,
    paidAt: null,
    status: "REQUESTED",
    assignedOperatorName: null,
    processingStartedAt: null,
    submittedAt: null,
    changeRequestCount: 0,
    changeRequestReason: null,
    changeRequestedAt: null,
    approvedAt: null,
    approvedMappingVersionNo: null,
    deliveredAt: null,
    cancelledAt: null,
    cancelReason: null,
    rejectedAt: null,
    rejectReason: null,
    directWorkAllowed: false,
    allowedActions: [],
    batchStatus: "UPLOADED",
    executionResult: null,
    submittedMapping: null,
    previewSummary: null,
    scopeNote: null,
    requestedAt: NOW,
    updatedAt: NOW,
    version: 1,
    ...overrides,
  };
}

function initialState(): MockSupportState {
  return {
    requests: [],
    nextRequestId: 500,
    exports: [
      {
        exportId: 901,
        scope: "TABLES",
        status: "COMPLETED",
        createdAt: "2026-11-10T08:00:00+09:00",
        fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        tables: ["CUSTOMER"],
        from: null,
        to: null,
        events: [
          { action: "REQUESTED", actorMembershipId: 1, occurredAt: "2026-11-10T08:00:00+09:00" },
          { action: "COMPLETED", actorMembershipId: null, occurredAt: "2026-11-10T08:00:10+09:00" },
        ],
        downloadUrl: "https://files.example.test/signed/901",
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        failureReason: null,
        polls: 1,
      },
    ],
    nextExportId: 910,
    exportPolicy: ["CUSTOMER"],
    schedule: {
      saved: false,
      enabled: false,
      frequency: null,
      tables: [],
      nextRunAt: null,
      scheduledByMembershipId: null,
      stoppedReason: null,
      version: 0,
      lastRun: null,
    },
    stepUpValid: true,
  };
}

export const supportState: MockSupportState = initialState();

function exportOptionFields(item: MockExport) {
  if (!isMockWorkFeatureOn("exportSummary")) return {};
  return {
    tables: item.tables ?? null,
    from: item.from ?? null,
    to: item.to ?? null,
    cancellable: item.status === "PENDING",
    retryable: item.status === "FAILED" || item.status === "CANCELLED",
    scheduled: item.scheduled === true,
  };
}

function exportDetail(item: MockExport): ExportDetailWire {
  return {
    exportId: item.exportId,
    status: item.status,
    downloadUrl: item.downloadUrl,
    expiresAt: item.expiresAt,
    fileExpiresAt: item.fileExpiresAt,
    failureReason: item.failureReason,
    ...exportOptionFields(item),
  };
}

function exportCreated(item: MockExport) {
  return {
    exportId: item.exportId,
    status: item.status,
    downloadUrl: null,
    expiresAt: null,
    fileExpiresAt: item.fileExpiresAt,
  };
}

function startExport(request: Pick<MockExport, "scope" | "tables" | "from" | "to">): MockExport {
  const created: MockExport = {
    exportId: supportState.nextExportId,
    scope: request.scope,
    status: "PENDING",
    createdAt: NOW,
    fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
    downloadUrl: null,
    expiresAt: null,
    failureReason: null,
    polls: 0,
    tables: request.scope === "FULL" ? null : (request.tables ?? []),
    from: request.from ?? null,
    to: request.to ?? null,
    events: [{ action: "REQUESTED", actorMembershipId: 1, occurredAt: NOW }],
  };
  supportState.nextExportId += 1;
  supportState.exports.unshift(created);
  return created;
}

function findOptionExport(exportId: unknown): MockExport | undefined {
  if (!isMockWorkFeatureOn("exportSummary")) return undefined;
  return supportState.exports.find((entry) => String(entry.exportId) === String(exportId));
}

function exportTransitionError() {
  return errorResponse(409, "INVALID_TRANSITION", "현재 상태에서는 처리할 수 없습니다.");
}

export function resetSupportState() {
  Object.assign(supportState, initialState());
}

function ownerOnly() {
  return migrationState.callerRole === "OWNER" ? null : mockErrors.forbidden();
}

function findRequest(id: string | readonly string[] | undefined) {
  return supportState.requests.find((item) => String(item.requestId) === String(id));
}

function touch(item: ImportSupportDetail) {
  item.version += 1;
  item.updatedAt = NOW;
}

function syncBatch(item: ImportSupportDetail) {
  const batch = migrationState.batches.find((entry) => entry.detail.batchId === item.importBatchId);
  if (batch) {
    batch.supportRequestId = item.requestId;
    batch.supportRequestStatus = item.status;
  }
  item.directWorkAllowed = ["CANCELLED", "REJECTED"].includes(item.status);
}

function checkMatch(request: Request, item: ImportSupportDetail) {
  const match = request.headers.get("If-Match");
  if (match === null) return errorResponse(400, "INVALID_REQUEST", "If-Match가 필요합니다.");
  if (Number(match) !== item.version) return mockErrors.versionConflict(item.version);
  return null;
}

export const migrationSupportHandlers = [
  http.get("/api/import-support-requests", ({ request }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 25);
    const filtered = supportState.requests.filter((item) => !status || item.status === status);
    return HttpResponse.json({
      items: filtered.slice(page * size, page * size + size).map((item) => ({
        requestId: item.requestId,
        importBatchId: item.importBatchId,
        sourceSystem: item.sourceSystem,
        status: item.status,
        quoteAmount: item.quoteAmount ?? null,
        updatedAt: item.updatedAt,
      })),
      page,
      size,
      totalElements: filtered.length,
    });
  }),

  http.post("/api/import-support-requests", async ({ request }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const body = (await request.json()) as {
      importBatchId: number;
      sourceSystem: string;
      estimatedRowCount: number;
    };
    const batch = migrationState.batches.find(
      (entry) => entry.detail.batchId === body.importBatchId,
    );
    if (!batch) return mockErrors.notFound();
    if (
      batch.supportRequestId !== null &&
      !["CANCELLED", "REJECTED"].includes(batch.supportRequestStatus ?? "")
    ) {
      return errorResponse(409, "IMPORT_BATCH_ALREADY_LINKED", "이미 연결된 파일입니다.");
    }
    if (!["UPLOADED", "MAPPING", "PREVIEW"].includes(batch.detail.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "신청할 수 없는 상태입니다.");
    }
    const item = buildMockSupportRequest({
      requestId: supportState.nextRequestId,
      importBatchId: body.importBatchId,
      sourceSystem: body.sourceSystem,
      estimatedRowCount: body.estimatedRowCount,
      batchStatus: batch.detail.status,
    });
    supportState.nextRequestId += 1;
    supportState.requests.unshift(item);
    syncBatch(item);
    return HttpResponse.json(
      {
        requestId: item.requestId,
        importBatchId: item.importBatchId,
        status: "REQUESTED",
        quoteAmount: null,
        updatedAt: NOW,
        version: 1,
      },
      { status: 200 },
    );
  }),

  http.get("/api/import-support-requests/:requestId", ({ params }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const item = findRequest(params.requestId);
    return item ? HttpResponse.json(item) : mockErrors.notFound();
  }),

  http.post("/api/import-support-requests/:requestId/accept-quote", ({ params }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const item = findRequest(params.requestId);
    if (!item) return mockErrors.notFound();
    if (item.status !== "QUOTED" && item.status !== "ACCEPTED") {
      return errorResponse(409, "INVALID_TRANSITION", "견적을 수락할 수 없는 상태입니다.");
    }
    item.status = "ACCEPTED";
    touch(item);
    syncBatch(item);
    return HttpResponse.json({
      requestId: item.requestId,
      officeId: 12,
      sourceSystem: item.sourceSystem,
      estimatedRowCount: item.estimatedRowCount,
      quoteAmount: item.quoteAmount ?? 220000,
      paymentOrderId: `IMPORT-${item.requestId}-1`,
      paymentAmount: item.quoteAmount ?? 220000,
      status: "ACCEPTED",
      requestedAt: item.requestedAt,
      deliveredAt: null,
    });
  }),

  http.post(
    "/api/import-support-requests/:requestId/payment/confirm",
    async ({ params, request }) => {
      const blocked = ownerOnly();
      if (blocked) return blocked;
      const item = findRequest(params.requestId);
      if (!item) return mockErrors.notFound();
      if (item.status !== "ACCEPTED") {
        return errorResponse(409, "INVALID_TRANSITION", "결제할 수 없는 상태입니다.");
      }
      const body = (await request.json()) as {
        paymentKey: string;
        orderId: string;
        amount: number;
      };
      if (body.paymentKey === "FAIL" || body.amount !== (item.quoteAmount ?? 220000)) {
        return errorResponse(402, "PAYMENT_FAILED", "결제가 승인되지 않았습니다.");
      }
      if (body.paymentKey === "VERIFYING") {
        return errorResponse(409, "PAYMENT_VERIFYING", "결제 확인 중입니다.");
      }
      item.status = "PAID";
      touch(item);
      syncBatch(item);
      return HttpResponse.json({
        requestId: item.requestId,
        status: "PAID",
        paidAt: NOW,
        updatedAt: NOW,
        version: item.version,
      });
    },
  ),

  http.post("/api/import-support-requests/:requestId/approve", ({ params, request }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const item = findRequest(params.requestId);
    if (!item) return mockErrors.notFound();
    const mismatch = checkMatch(request, item);
    if (mismatch) return mismatch;
    if (item.status !== "REVIEW") {
      return errorResponse(409, "INVALID_TRANSITION", "승인할 수 없는 상태입니다.");
    }
    item.status = "APPROVED";
    item.approvedAt = NOW;
    item.approvedMappingVersionNo = item.submittedMapping?.versionNo ?? 1;
    touch(item);
    syncBatch(item);
    return HttpResponse.json({
      requestId: item.requestId,
      status: "APPROVED",
      approvedMappingVersionNo: item.approvedMappingVersionNo,
      approvedAt: NOW,
      updatedAt: NOW,
      version: item.version,
    });
  }),

  http.post(
    "/api/import-support-requests/:requestId/request-changes",
    async ({ params, request }) => {
      const blocked = ownerOnly();
      if (blocked) return blocked;
      const item = findRequest(params.requestId);
      if (!item) return mockErrors.notFound();
      const mismatch = checkMatch(request, item);
      if (mismatch) return mismatch;
      if (item.status !== "REVIEW") {
        return errorResponse(409, "INVALID_TRANSITION", "수정을 요청할 수 없는 상태입니다.");
      }
      if (item.changeRequestCount >= 1) {
        return errorResponse(409, "CHANGE_REQUEST_LIMIT_EXCEEDED", "수정 요청 한도를 넘었습니다.");
      }
      const body = (await request.json()) as { reason: string };
      if (!body.reason?.trim())
        return mockErrors.validation([{ field: "reason", message: "사유가 필요합니다." }]);
      item.status = "PROCESSING";
      item.changeRequestCount += 1;
      item.changeRequestReason = body.reason;
      item.changeRequestedAt = NOW;
      touch(item);
      syncBatch(item);
      return HttpResponse.json({
        requestId: item.requestId,
        status: "PROCESSING",
        changeRequestCount: item.changeRequestCount,
        changeRequestedAt: NOW,
        updatedAt: NOW,
        version: item.version,
      });
    },
  ),

  http.post("/api/import-support-requests/:requestId/cancel", async ({ params, request }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const item = findRequest(params.requestId);
    if (!item) return mockErrors.notFound();
    const mismatch = checkMatch(request, item);
    if (mismatch) return mismatch;
    if (!["REQUESTED", "QUOTED", "ACCEPTED"].includes(item.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "결제 후에는 취소할 수 없습니다.");
    }
    const body = (await request.json().catch(() => ({}))) as { reason?: string };
    item.status = "CANCELLED";
    item.cancelledAt = NOW;
    item.cancelReason = body.reason ?? null;
    touch(item);
    syncBatch(item);
    return HttpResponse.json({
      requestId: item.requestId,
      status: "CANCELLED",
      cancelledAt: NOW,
      importBatchId: item.importBatchId,
      directWorkAllowed: true,
      updatedAt: NOW,
      version: item.version,
    });
  }),

  http.get("/api/exports", ({ request }) => {
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 25);
    const body: ExportListWire = {
      items: supportState.exports.slice(page * size, page * size + size).map((item) => ({
        exportId: item.exportId,
        scope: item.scope,
        status: item.status,
        createdAt: item.createdAt,
        fileExpiresAt: item.fileExpiresAt,
        ...exportOptionFields(item),
        ...(isMockWorkFeatureOn("exportSummary") ? { failureReason: item.failureReason } : {}),
      })),
      page,
      size,
      totalElements: supportState.exports.length,
    };
    return HttpResponse.json(body);
  }),

  http.get("/api/exports/allowed-tables", () => {
    const tables =
      migrationState.callerRole === "OWNER"
        ? MOCK_EXPORT_TABLES.map((table) => ({
            ...table,
            allowed: supportState.exportPolicy.includes(table.code),
          }))
        : MOCK_EXPORT_TABLES.filter((table) => supportState.exportPolicy.includes(table.code)).map(
            (table) => ({ ...table, allowed: true }),
          );
    const body: ExportAllowedTablesResponse = { tables };
    return HttpResponse.json(body);
  }),

  // 이전 서버는 summary를 내보내기 번호로 읽어 400으로 답한다.
  http.get("/api/exports/summary", () => {
    if (!isMockWorkFeatureOn("exportSummary")) {
      return mockErrors.validation([{ field: "exportId", message: "숫자를 입력해 주세요." }]);
    }
    const completed = supportState.exports.filter((item) => item.status === "COMPLETED");
    return HttpResponse.json({
      lastCompletedAt: completed[0]?.createdAt ?? null,
      inProgress: supportState.exports.filter((item) => item.status === "PENDING").length,
    });
  }),

  http.get("/api/exports/schedule", () => {
    if (!isMockWorkFeatureOn("exportSchedule")) return mockErrors.notFound();
    return ownerOnly() ?? HttpResponse.json(supportState.schedule);
  }),

  http.put("/api/exports/schedule", async ({ request }) => {
    if (!isMockWorkFeatureOn("exportSchedule")) return mockErrors.notFound();
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const body = (await request.json()) as ExportScheduleInput;
    const current = supportState.schedule;
    const ifMatch = request.headers.get("If-Match");
    if (body.enabled && !supportState.stepUpValid) return mockErrors.stepUpRequired();
    if (current.saved && ifMatch === null) {
      return mockErrors.validation([
        { field: "If-Match", code: "REQUIRED", message: "버전을 보내야 합니다." },
      ]);
    }
    if (current.saved && ifMatch !== String(current.version)) {
      return errorResponse(409, "VERSION_CONFLICT", "다른 곳에서 먼저 바뀌었습니다.");
    }
    supportState.schedule = {
      ...current,
      ...body,
      saved: true,
      nextRunAt: !body.enabled
        ? null
        : body.frequency === "MONTHLY"
          ? "2026-12-01T03:17:00+09:00"
          : "2027-01-01T03:17:00+09:00",
      scheduledByMembershipId: 1,
      stoppedReason: body.enabled ? null : "OWNER_STOPPED",
      version: current.version + 1,
    };
    return HttpResponse.json(supportState.schedule);
  }),

  http.post("/api/exports/:exportId/cancel", ({ params }) => {
    const item = findOptionExport(params.exportId);
    if (!item) return mockErrors.notFound();
    if (item.status !== "PENDING" && item.status !== "CANCELLED") return exportTransitionError();
    item.status = "CANCELLED";
    return HttpResponse.json(exportDetail(item));
  }),

  http.post("/api/exports/:exportId/retry", ({ params }) => {
    const item = findOptionExport(params.exportId);
    if (!item) return mockErrors.notFound();
    if (item.status !== "FAILED" && item.status !== "CANCELLED") return exportTransitionError();
    if (item.scope === "FULL" && !supportState.stepUpValid) return mockErrors.stepUpRequired();
    const existing = supportState.exports.find((entry) => entry.exportId === item.retriedAs);
    const created =
      existing ??
      startExport({ scope: item.scope, tables: item.tables, from: item.from, to: item.to });
    item.retriedAs = created.exportId;
    return HttpResponse.json(exportCreated(created), { status: 201 });
  }),

  http.get("/api/exports/:exportId/events", ({ params }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const item = findOptionExport(params.exportId);
    return item ? HttpResponse.json({ items: item.events ?? [] }) : mockErrors.notFound();
  }),

  http.post("/api/exports", async ({ request }) => {
    const body = (await request.json()) as {
      scope: string;
      tables?: string[];
      from?: string;
      to?: string;
    };
    if (body.from && body.to && body.from > body.to) {
      return mockErrors.validation([{ field: "from", message: "기간을 확인해 주세요." }]);
    }
    if (body.scope === "FULL") {
      if (migrationState.callerRole !== "OWNER") return mockErrors.forbidden();
      if (!supportState.stepUpValid) return mockErrors.stepUpRequired();
    } else {
      const allowed =
        migrationState.callerRole === "OWNER"
          ? MOCK_EXPORT_TABLES.map((table) => table.code)
          : supportState.exportPolicy;
      if (
        !body.tables ||
        body.tables.length === 0 ||
        body.tables.some((code) => !allowed.includes(code))
      ) {
        return migrationState.callerRole === "OWNER"
          ? mockErrors.validation([{ field: "tables", message: "허용되지 않는 표입니다." }])
          : mockErrors.forbidden();
      }
    }
    return HttpResponse.json(exportCreated(startExport(body)), { status: 201 });
  }),

  http.get("/api/exports/:exportId", ({ params }) => {
    const item = supportState.exports.find(
      (entry) => String(entry.exportId) === String(params.exportId),
    );
    if (!item) return mockErrors.notFound();
    if (item.status === "EXPIRED") return errorResponse(410, "EXPORT_EXPIRED", "만료되었습니다.");
    if (item.scheduled && item.status === "COMPLETED" && !supportState.stepUpValid) {
      return mockErrors.stepUpRequired();
    }
    const snapshot = exportDetail(item);
    item.polls += 1;
    if (item.status === "PENDING" && item.polls >= 2) {
      item.status = "COMPLETED";
      item.downloadUrl = `https://files.example.test/signed/${item.exportId}`;
      item.expiresAt = new Date(Date.now() + 600000).toISOString();
    }
    return HttpResponse.json(snapshot);
  }),

  http.put("/api/offices/current/export-policy", async ({ request }) => {
    const blocked = ownerOnly();
    if (blocked) return blocked;
    const body = (await request.json()) as { allowedTables: string[] };
    if (
      body.allowedTables.some((code) => !MOCK_EXPORT_TABLES.some((table) => table.code === code))
    ) {
      return mockErrors.validation([{ field: "allowedTables", message: "알 수 없는 표입니다." }]);
    }
    supportState.exportPolicy = body.allowedTables;
    return HttpResponse.json({
      tables: MOCK_EXPORT_TABLES.map((table) => ({
        ...table,
        allowed: body.allowedTables.includes(table.code),
      })),
    });
  }),
];
