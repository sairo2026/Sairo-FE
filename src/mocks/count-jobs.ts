import { http, HttpResponse } from "msw";
import { mockErrors } from "./error-responses";

type MockCountJob = {
  jobId: string;
  kind: string;
  criteriaKey: string;
  status: "RUNNING" | "SUCCEEDED" | "CANCELED";
  totalElements: number;
  countedAt?: string;
};

let jobs = new Map<string, MockCountJob>();
let sequence = 0;

export function resetMockCountJobs(): void {
  jobs = new Map();
  sequence = 0;
}

function view(job: MockCountJob) {
  return {
    jobId: job.jobId,
    status: job.status,
    elapsedMs: job.status === "RUNNING" ? 0 : 1_000,
    pollAfterMs: 1_000,
    ...(job.status === "SUCCEEDED"
      ? { totalElements: job.totalElements, countedAt: job.countedAt }
      : {}),
  };
}

/**
 * 서버의 정확한 건수 작업을 흉내 낸다.
 * 같은 조건의 진행 중 작업은 하나로 합치고(같은 jobId), 다른 조건이 진행 중이면 429(Retry-After 5초)를 돌려준다.
 * 작업은 요청 뒤 첫 상태 확인에서 끝난다. 시험에서 다른 흐름이 필요하면 server.use로 바꾼다.
 */
export function mockCountJobHandlers(
  kind: "customers" | "properties",
  countFor: (request: Request) => Promise<number>,
) {
  const base = `/api/${kind}/count-jobs`;
  return [
    http.post(base, async ({ request }) => {
      const { criteria } = (await request.clone().json()) as { criteria?: unknown };
      const criteriaKey = JSON.stringify(criteria ?? {});
      const active = [...jobs.values()].filter(
        (job) => job.kind === kind && job.status === "RUNNING",
      );
      const same = active.find((job) => job.criteriaKey === criteriaKey);
      if (same) return HttpResponse.json({ ...view(same), deduplicated: true }, { status: 202 });
      if (active.length > 0) return mockErrors.rateLimited(5);
      sequence += 1;
      const job: MockCountJob = {
        jobId: `mock-count-job-${sequence}`,
        kind,
        criteriaKey,
        status: "RUNNING",
        totalElements: await countFor(request),
      };
      jobs.set(job.jobId, job);
      return HttpResponse.json(view(job), { status: 202 });
    }),
    http.get(`${base}/:jobId`, ({ params }) => {
      const job = jobs.get(String(params.jobId));
      if (!job || job.kind !== kind) return mockErrors.notFound();
      if (job.status === "RUNNING") {
        job.status = "SUCCEEDED";
        job.countedAt = new Date().toISOString();
      }
      return HttpResponse.json(view(job));
    }),
    http.delete(`${base}/:jobId`, ({ params }) => {
      const job = jobs.get(String(params.jobId));
      if (job && job.kind === kind && job.status === "RUNNING") job.status = "CANCELED";
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}
