import { ApiError } from "@/shared/api/api-error";
import type { CountJob } from "@/shared/api/count-jobs";

/** 정확한 건수 작업의 화면 상태. 목록·검색·등록은 어느 상태에서도 막지 않는다. */
export type ExactCountView =
  | { phase: "idle" }
  | { phase: "requesting" }
  | {
      phase: "active";
      status: "QUEUED" | "RUNNING";
      /** 서버가 알려준 경과 시간과 그 값을 받은 시각(밀리초). 화면은 이 둘로 경과 초를 센다. */
      elapsedMs: number;
      receivedAt: number;
    }
  | { phase: "canceling" }
  | {
      phase: "succeeded";
      totalElements: number;
      countedAt?: string;
      /** 최근에 센 결과를 서버가 그대로 돌려준 경우 */
      reused: boolean;
    }
  /** 서버가 정확한 건수 작업을 지원하지 않고 상한까지만 셀 수 있는 경우 */
  | { phase: "limited"; cappedAt?: number }
  | { phase: "failed"; reason: "job" | "request" | "status" }
  | { phase: "canceled" }
  | { phase: "expired" }
  /**
   * 접수(POST)가 429로 거절됨. reason은 서버가 알려 준 사유이며 없으면(프록시 등 서버 밖 429·알 수 없는 사유) 중립 안내를 한다.
   * busy: 다른 조건의 계산이 자리를 차지함, interval: 직전 실행 뒤 재접수 간격, budget: 시간당 접수 한도.
   */
  | { phase: "busy"; retryAfterSeconds: number; reason?: CountJobLimitReason };

/** 서버가 알려 주는 count-jobs 429 사유. 그 밖의 값은 알 수 없는 사유로 보고 reason 없이 중립 안내를 한다. */
export type CountJobLimitReason = "busy" | "interval" | "budget";

const LIMIT_REASONS: Record<string, CountJobLimitReason> = {
  COUNT_JOB_BUSY: "busy",
  COUNT_JOB_INTERVAL: "interval",
  COUNT_JOB_BUDGET: "budget",
};

export function limitReasonOf(error: ApiError): CountJobLimitReason | undefined {
  const reason = error.reason;
  return reason !== undefined && Object.hasOwn(LIMIT_REASONS, reason)
    ? LIMIT_REASONS[reason]
    : undefined;
}

export type ExactCountFallbackResult = {
  totalElements: number;
  capped: boolean;
  cappedAt?: number;
  countedAt?: string;
};

export type ExactCountJobApi = {
  start(criteria: object, signal: AbortSignal): Promise<CountJob>;
  poll(jobId: string, signal: AbortSignal): Promise<CountJob>;
  cancel(jobId: string, options?: { keepalive?: boolean }): Promise<unknown>;
  /** count-jobs가 없는 서버(404·405)에서 쓰는 기존 동기 건수 조회 */
  fallback(criteria: object, signal: AbortSignal): Promise<ExactCountFallbackResult>;
};

export type ExactCountSnapshot = { key: string; view: ExactCountView };

export const IDLE_VIEW: ExactCountView = { phase: "idle" };

/** 혼잡(429)이면 서버가 알려준 시간만큼 기다려 두 번까지만 다시 요청한다. 오래 기다리라고 하면 자동으로 다시 하지 않는다. */
export const RATE_LIMIT_AUTO_RETRIES = 2;
export const AUTO_RETRY_MAX_SECONDS = 10;
export const DEFAULT_RETRY_SECONDS = 5;
/** 상태 조회가 연달아 이만큼 실패하면 멈추고 사용자가 다시 확인하게 한다. */
export const MAX_STATUS_FAILURES = 3;
const STATUS_RETRY_DELAY_MS = 2_000;
/** 상태 조회가 429(서버 밖 제한 포함)를 받으면 실패로 세지 않고 알려 준 시간만큼 기다린다. 이만큼 연달아 받으면 멈춘다. */
const MAX_POLL_RATE_LIMITS = 10;
const MIN_POLL_RATE_LIMIT_MS = 2_000;
const MAX_POLL_RATE_LIMIT_MS = 30_000;
const MIN_POLL_MS = 500;
const MAX_POLL_MS = 10_000;

/** 서버가 pollAfterMs를 주면 그 값(500ms~10초로 제한)을, 없으면 경과 시간에 따라 1초→2초→5초로 늘린다. */
export function nextPollDelay(job: Pick<CountJob, "pollAfterMs" | "elapsedMs">): number {
  if (job.pollAfterMs !== undefined) {
    return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, job.pollAfterMs));
  }
  const elapsed = job.elapsedMs ?? 0;
  if (elapsed < 10_000) return 1_000;
  if (elapsed < 60_000) return 2_000;
  return 5_000;
}

type Timer = ReturnType<typeof setTimeout>;

type Environment = {
  now: () => number;
  isHidden: () => boolean;
};

const DEFAULT_ENVIRONMENT: Environment = {
  now: () => new Date().getTime(),
  isHidden: () => typeof document !== "undefined" && document.hidden,
};

function isStatus(error: unknown, ...statuses: number[]): error is ApiError {
  return error instanceof ApiError && statuses.includes(error.status);
}

/**
 * 정확한 건수 작업을 요청하고 끝날 때까지 확인하는 상태 기계. React와 무관하게 시험할 수 있다.
 * 같은 사무소·종류·조건의 작업은 서버가 하나로 합치므로, 한 사람의 취소는 같은 작업을 보던 모두에게 CANCELED로 보인다.
 */
export class ExactCountJobController {
  private snapshot: ExactCountSnapshot = { key: "", view: IDLE_VIEW };
  private readonly listeners = new Set<() => void>();
  private criteria: object = {};
  private generation = 0;
  private timer: Timer | undefined;
  private abort: AbortController | undefined;
  private jobId: string | undefined;
  private statusFailures = 0;
  private rateLimitRetries = 0;
  private pollRateLimits = 0;
  private pausedWhileHidden = false;

  constructor(
    private readonly api: ExactCountJobApi,
    private readonly env: Environment = DEFAULT_ENVIRONMENT,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ExactCountSnapshot => this.snapshot;

  /** 건수를 세는 조건을 알려준다. 조건이 바뀌면 진행 중인 작업을 취소하고 처음 상태로 돌아간다. */
  configure(key: string, criteria: object) {
    if (key === this.snapshot.key) {
      this.criteria = criteria;
      return;
    }
    this.stop(true);
    this.criteria = criteria;
    this.snapshot = { key, view: IDLE_VIEW };
    this.emit();
  }

  /** 화면을 떠날 때 진행 중인 작업을 정리한다. 다시 마운트되어도 이어서 쓸 수 있다. */
  dispose() {
    this.stop(true);
    if (this.snapshot.view.phase !== "idle") this.setView(IDLE_VIEW);
  }

  /** 탭이 다시 보이면 멈춰 있던 상태 확인을 이어간다. */
  resumeIfVisible() {
    if (!this.pausedWhileHidden || this.env.isHidden()) return;
    this.pausedWhileHidden = false;
    void this.poll(this.generation);
  }

  request() {
    const phase = this.snapshot.view.phase;
    if (phase === "requesting" || phase === "active" || phase === "canceling") return;
    this.stop(false);
    this.rateLimitRetries = 0;
    this.statusFailures = 0;
    this.pollRateLimits = 0;
    void this.begin(this.generation);
  }

  /** 상태 확인이 연달아 실패해 멈춘 작업을 사용자가 다시 확인한다. */
  recheck() {
    if (this.jobId === undefined) return;
    this.statusFailures = 0;
    this.pollRateLimits = 0;
    this.setView({ phase: "requesting" });
    void this.poll(this.generation);
  }

  async cancel() {
    const jobId = this.jobId;
    if (jobId === undefined) return;
    const generation = this.generation;
    this.clearTimer();
    this.setView({ phase: "canceling" });
    try {
      await this.api.cancel(jobId);
      if (generation !== this.generation) return;
      this.jobId = undefined;
      this.setView({ phase: "canceled" });
    } catch {
      if (generation !== this.generation) return;
      // 취소를 서버가 받았는지 알 수 없으므로 작업이 계속 도는 것으로 보고 상태 확인을 잇는다.
      void this.poll(generation);
    }
  }

  private async begin(generation: number) {
    if (generation !== this.generation) return;
    const controller = new AbortController();
    this.abort = controller;
    this.setView({ phase: "requesting" });
    try {
      const job = await this.api.start(this.criteria, controller.signal);
      if (generation !== this.generation) return;
      this.apply(job, generation, true);
    } catch (error) {
      if (controller.signal.aborted || generation !== this.generation) return;
      await this.handleStartError(error, generation, controller);
    }
  }

  private async handleStartError(error: unknown, generation: number, controller: AbortController) {
    if (isStatus(error, 404, 405)) {
      await this.runFallback(generation, controller);
      return;
    }
    if (isStatus(error, 429)) {
      const retryAfter = error.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS;
      const reason = limitReasonOf(error);
      // 간격·한도 제한은 서버가 알려 준 시간이 지나야 풀리므로(한도는 최대 1시간) 화면이 자동으로 다시 요청하지 않고 사용자가 다시 요청하게 한다. 점유와 사유를 모르는 429만 자동 재시도한다.
      const retryable = reason === undefined || reason === "busy";
      if (
        retryable &&
        retryAfter <= AUTO_RETRY_MAX_SECONDS &&
        this.rateLimitRetries < RATE_LIMIT_AUTO_RETRIES
      ) {
        this.rateLimitRetries += 1;
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void this.begin(generation);
        }, retryAfter * 1_000);
        return;
      }
      this.setView(
        reason === undefined
          ? { phase: "busy", retryAfterSeconds: retryAfter }
          : { phase: "busy", retryAfterSeconds: retryAfter, reason },
      );
      return;
    }
    this.setView({ phase: "failed", reason: "request" });
  }

  private async runFallback(generation: number, controller: AbortController) {
    try {
      const result = await this.api.fallback(this.criteria, controller.signal);
      if (controller.signal.aborted || generation !== this.generation) return;
      if (result.capped) {
        this.setView({ phase: "limited", cappedAt: result.cappedAt });
        return;
      }
      this.setView({
        phase: "succeeded",
        totalElements: result.totalElements,
        countedAt: result.countedAt,
        reused: false,
      });
    } catch (error) {
      if (controller.signal.aborted || generation !== this.generation) return;
      if (isStatus(error, 429)) {
        await this.handleStartError(error, generation, controller);
        return;
      }
      this.setView({ phase: "failed", reason: "request" });
    }
  }

  private apply(job: CountJob, generation: number, fromStart: boolean) {
    if (generation !== this.generation) return;
    switch (job.status) {
      case "SUCCEEDED":
        this.jobId = undefined;
        if (job.totalElements === undefined) {
          this.setView({ phase: "failed", reason: "job" });
          return;
        }
        this.setView({
          phase: "succeeded",
          totalElements: job.totalElements,
          countedAt: job.countedAt,
          reused: fromStart,
        });
        return;
      case "QUEUED":
      case "RUNNING":
        this.jobId = job.jobId;
        this.setView({
          phase: "active",
          status: job.status,
          elapsedMs: job.elapsedMs ?? 0,
          receivedAt: this.env.now(),
        });
        this.schedulePoll(nextPollDelay(job), generation);
        return;
      case "FAILED":
        this.jobId = undefined;
        this.setView({ phase: "failed", reason: "job" });
        return;
      case "CANCELED":
        // 같은 작업을 요청한 다른 사람이 취소했을 수도 있다. 어느 쪽이든 다시 요청할 수 있다.
        this.jobId = undefined;
        this.setView({ phase: "canceled" });
        return;
      case "EXPIRED":
        this.jobId = undefined;
        this.setView({ phase: "expired" });
        return;
    }
  }

  private schedulePoll(delayMs: number, generation: number) {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.poll(generation);
    }, delayMs);
  }

  private async poll(generation: number) {
    const jobId = this.jobId;
    if (jobId === undefined || generation !== this.generation) return;
    if (this.env.isHidden()) {
      // 숨겨진 탭에서는 확인을 멈추고, 다시 보일 때 이어간다.
      this.pausedWhileHidden = true;
      return;
    }
    const controller = new AbortController();
    this.abort = controller;
    try {
      const job = await this.api.poll(jobId, controller.signal);
      if (controller.signal.aborted || generation !== this.generation) return;
      this.statusFailures = 0;
      this.pollRateLimits = 0;
      this.apply(job, generation, false);
    } catch (error) {
      if (controller.signal.aborted || generation !== this.generation) return;
      if (isStatus(error, 404)) {
        this.jobId = undefined;
        this.setView({ phase: "expired" });
        return;
      }
      if (isStatus(error, 429)) {
        this.pollRateLimits += 1;
        if (this.pollRateLimits >= MAX_POLL_RATE_LIMITS) {
          this.setView({ phase: "failed", reason: "status" });
          return;
        }
        const waitMs = (error.retryAfterSeconds ?? 0) * 1_000;
        this.schedulePoll(
          Math.min(MAX_POLL_RATE_LIMIT_MS, Math.max(MIN_POLL_RATE_LIMIT_MS, waitMs)),
          generation,
        );
        return;
      }
      this.statusFailures += 1;
      if (this.statusFailures >= MAX_STATUS_FAILURES) {
        this.setView({ phase: "failed", reason: "status" });
        return;
      }
      this.schedulePoll(STATUS_RETRY_DELAY_MS, generation);
    }
  }

  /** 진행 중인 요청·대기를 멈추고 서버의 작업도 취소한다(서버가 TTL로 정리하므로 실패해도 안전하다). */
  private stop(releaseJob: boolean) {
    this.generation += 1;
    this.clearTimer();
    this.abort?.abort();
    this.abort = undefined;
    this.pausedWhileHidden = false;
    const jobId = this.jobId;
    this.jobId = undefined;
    if (releaseJob && jobId !== undefined) {
      void Promise.resolve(this.api.cancel(jobId, { keepalive: true })).catch(() => undefined);
    }
  }

  private clearTimer() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private setView(view: ExactCountView) {
    this.snapshot = { key: this.snapshot.key, view };
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}
