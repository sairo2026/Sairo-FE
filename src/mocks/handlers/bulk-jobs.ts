import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockAuthContext } from "./auth";
import { bumpMockCustomer, filteredCustomers, getMockCustomerState } from "./customer";
import { bumpMockProperty, getMockPropertyState, matchingProperties } from "./property";
import { mockMemberName } from "./work";

type Target = { id: number; version: number };
type JobBody = {
  kind: string;
  selection: {
    type: string;
    property?: Record<string, string | number | boolean>;
    customer?: Record<string, string | number | boolean>;
    items?: Target[];
  };
  managingMembershipId?: number;
  categoryId?: number;
  onlyUnassigned?: boolean;
};
type JobItem = Target & {
  itemNo: number;
  result: "PENDING" | "SUCCEEDED" | "UNCHANGED" | "FAILED";
  reason: string | null;
};
type Job = {
  jobId: number;
  body: JobBody;
  status: string;
  items: JobItem[];
  createdAt: string;
  finishedAt: string | null;
  /** 방금 한 묶음을 처리해 다음 묶음까지 쉬는 중인지 */
  isResting?: boolean;
};

const NOW = "2026-11-10T09:00:00+09:00";
/** 진행 중인 모습을 보여 주려고 이만큼 나눠 처리한다. */
const STEPS = 2;
/** 묶음 사이에 쉬는 시간. 화면이 다시 읽는 간격보다 조금 짧다. */
const STEP_MS = 2_400;

let enabled = false;
let jobs: Job[] = [];

/** 일괄 작업이 있는 서버를 흉내 낼지 정한다. 꺼져 있으면 기능이 없는 서버처럼 404를 준다. */
export function setMockBulkJobsEnabled(value: boolean): void {
  enabled = value;
}

export function resetMockBulkJobs(): void {
  enabled = false;
  jobs = [];
}

const isCustomerKind = (kind: string) => kind === "CUSTOMER_ASSIGN";
const findProperty = (id: number) =>
  getMockPropertyState().properties.find((item) => item.propertyId === id);
const findCustomer = (id: number) =>
  getMockCustomerState().customers.find((item) => item.customerId === id);

function targetsOf(body: JobBody): Target[] {
  const { selection } = body;
  if (selection.type === "ITEMS") return selection.items ?? [];
  const criteria = isCustomerKind(body.kind) ? selection.customer : selection.property;
  const params = new URLSearchParams(
    Object.entries(criteria ?? {}).map(([key, value]) => [key, String(value)]),
  );
  if (isCustomerKind(body.kind)) {
    return filteredCustomers(new URL(`http://localhost/?${params.toString()}`)).map((item) => ({
      id: item.customerId,
      version: item.version,
    }));
  }
  const found = matchingProperties(params);
  if (!Array.isArray(found)) return [];
  return found
    .filter((item) => body.kind !== "PROPERTY_ACTIVATE" || item.registrationStage === "DRAFT")
    .map((item) => ({ id: item.propertyId, version: item.version }));
}

function processItem(body: JobBody, item: JobItem): Pick<JobItem, "result" | "reason"> {
  const failed = (reason: string) => ({ result: "FAILED" as const, reason });
  const unchanged = (reason: string) => ({ result: "UNCHANGED" as const, reason });
  const manager = body.managingMembershipId;
  if (isCustomerKind(body.kind)) {
    const customer = findCustomer(item.id);
    if (!customer) return failed("RESOURCE_NOT_FOUND");
    if (customer.deletedAt) return failed("CUSTOMER_ARCHIVED");
    if (customer.version !== item.version) return failed("VERSION_CONFLICT");
    if (customer.managingMembershipId === manager) return unchanged("ALREADY_ASSIGNED");
    bumpMockCustomer(customer, { managingMembershipId: manager });
    return { result: "SUCCEEDED", reason: null };
  }
  const property = findProperty(item.id);
  if (!property) return failed("RESOURCE_NOT_FOUND");
  if (property.deletedAt) return failed("PROPERTY_ARCHIVED");
  if (property.version !== item.version) return failed("VERSION_CONFLICT");
  if (body.kind === "PROPERTY_CATEGORY") {
    if (property.categoryId === body.categoryId) return unchanged("ALREADY_IN_CATEGORY");
    const category = getMockPropertyState().categories.find(
      (entry) => entry.categoryId === body.categoryId,
    );
    if (!category) return failed("INVALID_REQUEST");
    bumpMockProperty(property, { categoryId: category.categoryId, categoryName: category.name });
    return { result: "SUCCEEDED", reason: null };
  }
  if (body.kind === "PROPERTY_ASSIGN") {
    const current = property.managingMembershipId;
    if (current === manager || (body.onlyUnassigned && current)) {
      return unchanged("ALREADY_ASSIGNED");
    }
    bumpMockProperty(property, {
      managingMembershipId: manager,
      managingMemberName: mockMemberName(manager ?? 0, "담당자"),
    });
    return { result: "SUCCEEDED", reason: null };
  }
  if (property.registrationStage === "ACTIVE") return unchanged("ALREADY_ACTIVE");
  if (!property.address) return failed("ADDRESS_REQUIRED");
  bumpMockProperty(property, {
    registrationStage: "ACTIVE",
    managingMembershipId: property.managingMembershipId ?? manager ?? 2,
  });
  return { result: "SUCCEEDED", reason: null };
}

/** 다시 시도는 충돌 항목을 처리하지 않고, 작업을 만들 때 본 버전도 바꾸지 않는다. */
const canRetry = (item: JobItem) => item.result === "FAILED" && item.reason !== "VERSION_CONFLICT";

const isActive = (job: Job) => job.status === "PENDING" || job.status === "RUNNING";

/** 목록이든 상세든 작업을 읽을 때 진행한다. 두 조회가 겹쳐도 한 묶음만 처리하도록 묶음 사이에 쉰다. */
function advance(job: Job): void {
  if (!isActive(job) || job.isResting) return;
  job.isResting = true;
  setTimeout(() => (job.isResting = false), STEP_MS);
  const pending = job.items.filter((item) => item.result === "PENDING");
  for (const item of pending.slice(0, Math.ceil(job.items.length / STEPS))) {
    Object.assign(item, processItem(job.body, item));
  }
  const isDone = job.items.every((item) => item.result !== "PENDING");
  job.status = isDone ? "COMPLETED" : "RUNNING";
  job.finishedAt = isDone ? new Date().toISOString() : null;
}

function toResponse(job: Job) {
  const count = (result: JobItem["result"]) =>
    job.items.filter((item) => item.result === result).length;
  const unprocessed = count("PENDING");
  return {
    jobId: job.jobId,
    kind: job.body.kind,
    status: job.status,
    total: job.items.length,
    processed: job.items.length - unprocessed,
    succeeded: count("SUCCEEDED"),
    unchanged: count("UNCHANGED"),
    failed: count("FAILED"),
    unprocessed,
    failureReason: null,
    cancellable: isActive(job),
    retryable: job.status === "COMPLETED" && job.items.some(canRetry),
    managingMembershipId: job.body.managingMembershipId ?? null,
    categoryId: job.body.categoryId ?? null,
    sourceBatchId: null,
    createdByMembershipId: 2,
    createdAt: job.createdAt,
    startedAt: job.status === "PENDING" ? null : job.createdAt,
    finishedAt: job.finishedAt,
  };
}

function refusal(): Response | null {
  if (!enabled) return mockErrors.notFound();
  const role = getMockAuthContext()?.role;
  return role === "OWNER" || role === "AGENT" ? null : mockErrors.forbidden();
}

function withJob(id: string | readonly string[] | undefined, run: (job: Job) => Response) {
  const refused = refusal();
  if (refused) return refused;
  const job = jobs.find((item) => String(item.jobId) === String(id));
  return job ? run(job) : mockErrors.notFound();
}

const conflict = () => errorResponse(409, "INVALID_TRANSITION", "지금은 처리할 수 없습니다.");

export const bulkJobHandlers = [
  http.get("/api/bulk-jobs", () => {
    const refused = refusal();
    if (refused) return refused;
    jobs.forEach(advance);
    return HttpResponse.json({
      items: jobs.slice(0, 25).map(toResponse),
      page: 0,
      size: 25,
      hasNext: false,
    });
  }),

  http.post("/api/bulk-jobs/preview", async ({ request }) => {
    const refused = refusal();
    if (refused) return refused;
    const body = (await request.json()) as JobBody;
    const targets = targetsOf(body);
    const blocked = targets.filter((item) => !findProperty(item.id)?.address).length;
    return HttpResponse.json({
      kind: body.kind,
      total: targets.length,
      maxItems: 50_000,
      breakdown:
        body.kind === "PROPERTY_ACTIVATE"
          ? [
              { reason: "READY", count: targets.length - blocked },
              { reason: "ADDRESS_REQUIRED", count: blocked },
            ]
          : [],
    });
  }),

  http.post("/api/bulk-jobs", ({ request }) => {
    const refused = refusal();
    if (refused) return refused;
    return withIdempotency(request, "bulk-job", async () => {
      const body = (await request.json()) as JobBody;
      const targets = targetsOf(body);
      if (targets.length === 0) {
        return mockErrors.validation([
          { field: "selection", code: "REQUIRED", message: "대상이 없습니다." },
        ]);
      }
      if (jobs.filter(isActive).length >= 2) return mockErrors.rateLimited(30);
      const job: Job = {
        jobId: 7_001 + jobs.length,
        body,
        status: "PENDING",
        items: targets.map((target, index) => ({
          ...target,
          itemNo: index + 1,
          result: "PENDING",
          reason: null,
        })),
        createdAt: NOW,
        finishedAt: null,
      };
      jobs = [job, ...jobs];
      return HttpResponse.json(toResponse(job), { status: 201 });
    });
  }),

  http.get("/api/bulk-jobs/:jobId", ({ params }) =>
    withJob(params.jobId, (job) => {
      advance(job);
      return HttpResponse.json(toResponse(job));
    }),
  ),

  http.get("/api/bulk-jobs/:jobId/items", ({ params, request }) =>
    withJob(params.jobId, (job) => {
      const query = new URL(request.url).searchParams;
      const result = query.get("result");
      const size = Number(query.get("size") ?? 25);
      const after = Number(query.get("cursor") ?? 0);
      const found = job.items.filter(
        (item) => item.itemNo > after && (result === null || item.result === result),
      );
      const page = found.slice(0, size);
      const isCustomer = isCustomerKind(job.body.kind);
      return HttpResponse.json({
        items: page.map((item) => ({
          itemNo: item.itemNo,
          targetType: isCustomer ? "CUSTOMER" : "PROPERTY",
          targetId: item.id,
          name: (isCustomer ? findCustomer(item.id) : findProperty(item.id))?.name ?? null,
          result: item.result,
          reason: item.reason,
          version:
            (isCustomer ? findCustomer(item.id) : findProperty(item.id))?.version ?? item.version,
        })),
        nextCursor: found.length > size ? String(page.at(-1)?.itemNo) : null,
      });
    }),
  ),

  http.post("/api/bulk-jobs/:jobId/cancel", ({ params }) =>
    withJob(params.jobId, (job) => {
      if (!isActive(job)) return conflict();
      job.status = "CANCELLED";
      job.finishedAt = new Date().toISOString();
      return HttpResponse.json(toResponse(job));
    }),
  ),

  http.post("/api/bulk-jobs/:jobId/retry", ({ params }) =>
    withJob(params.jobId, (job) => {
      const failed = job.items.filter(canRetry);
      if (job.status !== "COMPLETED" || failed.length === 0) return conflict();
      for (const item of failed) Object.assign(item, { result: "PENDING", reason: null });
      job.status = "PENDING";
      job.isResting = false;
      job.finishedAt = null;
      return HttpResponse.json(toResponse(job));
    }),
  ),

  http.post("/api/work/reassign", async ({ request }) => {
    const role = getMockAuthContext()?.role;
    if (role !== "OWNER" && role !== "AGENT") return mockErrors.forbidden();
    return withIdempotency(request, "work-reassign", async () => {
      const { toMembershipId, items } = (await request.json()) as {
        toMembershipId: number;
        items: Array<{ targetType: string; targetId: number; version: number }>;
      };
      if (items.length === 0 || items.length > 100) {
        return mockErrors.validation([
          { field: "items", code: "OUT_OF_RANGE", message: "1건 이상 100건 이하여야 합니다." },
        ]);
      }
      const find = (item: (typeof items)[number]) =>
        item.targetType === "CUSTOMER" ? findCustomer(item.targetId) : findProperty(item.targetId);
      for (const item of items) {
        const target = find(item);
        if (!target) return mockErrors.notFound();
        if (target.version !== item.version) return mockErrors.versionConflict(target.version);
      }
      const results = items.map((item) => {
        const target = find(item);
        const previous = target?.managingMembershipId ?? null;
        const changed = previous !== toMembershipId;
        if (changed && target) {
          if ("customerId" in target) {
            bumpMockCustomer(target, { managingMembershipId: toMembershipId });
          } else {
            bumpMockProperty(target, {
              managingMembershipId: toMembershipId,
              managingMemberName: mockMemberName(toMembershipId, "담당자"),
            });
          }
        }
        return {
          targetType: item.targetType,
          targetId: item.targetId,
          previousMembershipId: previous,
          assigneeMembershipId: toMembershipId,
          version: item.version + (changed ? 1 : 0),
          changed,
        };
      });
      const changed = results.filter((item) => item.changed).length;
      return HttpResponse.json({ changed, unchanged: results.length - changed, items: results });
    });
  }),
];
