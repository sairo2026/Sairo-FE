"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useHasOpsRole, useOpsSession } from "../../model/ops-session";
import { OPS_WORK_ROLES } from "../../model/roles";

const labels = {
  NOT_CONSENTED: "미동의",
  CONSENTED: "동의 완료",
  WITHDRAWN: "철회",
  RECONSENT_REQUIRED: "최신 고지 재동의 필요",
};
// 운영자는 대신 동의할 수 없다. 대표에게 무엇을 안내할지만 알린다.
const requiredNext = {
  NOT_CONSENTED:
    "대표가 사이로에 로그인해 '재위탁 동의' 화면에서 직접 동의해야 합니다. 그전에는 고객과 계약을 새로 등록하거나 고객 자료를 가져올 수 없습니다.",
  CONSENTED: null,
  WITHDRAWN:
    "대표가 철회했습니다. 다시 이용하려면 대표가 '재위탁 동의' 화면에서 직접 동의해야 합니다. 자료 내보내기와 해지는 그대로 할 수 있습니다.",
  RECONSENT_REQUIRED:
    "고지나 수탁사 목록이 바뀌었습니다. 대표가 '재위탁 동의' 화면에서 새 내용을 확인하고 직접 다시 동의해야 합니다.",
};
const version = z.string().trim().min(1);
const evidence = z.object({
  recordedAt: z.iso.datetime({ offset: true }),
  noticeVersion: version,
  providerListVersion: version,
});
const purpose = z
  .object({
    state: z.enum(["NOT_CONSENTED", "CONSENTED", "WITHDRAWN", "RECONSENT_REQUIRED"]),
    lastConsent: evidence.nullish(),
    lastWithdrawal: evidence.nullish(),
  })
  .refine((item) => {
    if (item.state === "NOT_CONSENTED") return !item.lastConsent && !item.lastWithdrawal;
    if (item.state === "WITHDRAWN") return Boolean(item.lastWithdrawal);
    return Boolean(item.lastConsent);
  });
const statusSchema = z.object({
  officeId: z.number().int().positive(),
  currentNoticeVersion: version,
  currentProviderListVersion: version,
  required: purpose,
  optional: purpose,
});

function History({ title, item }: { title: string; item: z.infer<typeof purpose> }) {
  return (
    <section className="grid gap-2 border-t border-line pt-3">
      <h3 className="text-body font-semibold text-ink">
        {title} · {labels[item.state]}
      </h3>
      <dl className="grid gap-2 text-caption text-ink-2">
        {(
          [
            ["최근 동의", item.lastConsent],
            ["최근 철회", item.lastWithdrawal],
          ] as const
        ).map(([label, event]) => (
          <div key={label} className="flex flex-wrap gap-x-3">
            <dt>{label}</dt>
            <dd className="min-w-0 break-all">
              {event ? (
                <>
                  <time dateTime={event.recordedAt}>
                    {formatSeoulDateTime(event.recordedAt)} KST
                  </time>{" "}
                  · 고지 {event.noticeVersion} · 수탁사 목록 {event.providerListVersion}
                </>
              ) : (
                "기록 없음"
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Status = z.infer<typeof statusSchema>;
function ConsentRead({ officeId }: { officeId: number }) {
  const [result, setResult] = useState<"idle" | "pending" | "error" | "expired" | Status>("idle");
  const active = useRef<AbortController | null>(null);
  const expiry = useRef<number | null>(null);
  useEffect(() => {
    function hide() {
      if (expiry.current !== null) window.clearTimeout(expiry.current);
      expiry.current = null;
      active.current?.abort();
      active.current = null;
      setResult((current) => (current === "idle" ? "idle" : "expired"));
    }
    function onVisibility() {
      if (document.hidden) hide();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", hide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", hide);
      if (expiry.current !== null) window.clearTimeout(expiry.current);
      active.current?.abort();
    };
  }, []);

  async function read() {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    // 조회 자체가 감사 대상이다. 뒤에서 자동 재조회하지 않고, 대기 시간까지 포함해 만료한다.
    if (expiry.current !== null) window.clearTimeout(expiry.current);
    const started = Date.now();
    const lifetime = 60_000;
    expiry.current = window.setTimeout(() => {
      request.abort();
      if (active.current === request) active.current = null;
      expiry.current = null;
      setResult("expired");
    }, lifetime);
    setResult("pending");
    try {
      const data = await apiFetch(`/api/ops/offices/${officeId}/subprocessing-consent`, {
        signal: request.signal,
        cache: "no-store",
        retry: false,
        schema: statusSchema,
      });
      if (request.signal.aborted || active.current !== request) return;
      const elapsed = Date.now() - started;
      if (elapsed < 0 || elapsed >= lifetime) setResult("expired");
      else if (data.officeId === officeId) setResult(data);
      else throw new Error("조회 대상을 확인할 수 없습니다.");
    } catch {
      if (!request.signal.aborted && active.current === request) {
        if (expiry.current !== null) window.clearTimeout(expiry.current);
        expiry.current = null;
        setResult("error");
      }
    } finally {
      if (active.current === request) active.current = null;
    }
  }
  return (
    <Card title="사무소 재위탁 동의">
      <div className="grid gap-3">
        <p className="text-caption text-ink-2">
          조회 기록이 남습니다. 동의와 철회는 사무소 대표만 할 수 있습니다.
        </p>
        <div>
          <Button
            variant="outlined"
            size="sm"
            isLoading={result === "pending"}
            disabled={result === "pending"}
            onClick={read}
          >
            재위탁 동의 상태 조회
          </Button>
        </div>
        {result === "error" ? (
          <FormAlert>동의 상태를 조회하지 못했습니다. 동의 여부를 판단할 수 없습니다.</FormAlert>
        ) : null}
        {result === "expired" ? (
          <p role="status">조회 시간이 만료되었습니다. 다시 조회하세요.</p>
        ) : null}
        {typeof result !== "string" ? (
          <>
            <p className="text-caption text-ink-2">
              조회 시점의 기록입니다. 변경 여부는 다시 조회해 확인하세요.
            </p>
            <p role="status" className="break-all text-body text-ink">
              현재 고지 {result.currentNoticeVersion} · 수탁사 목록{" "}
              {result.currentProviderListVersion}
            </p>
            <History title="필수 · 서비스 운영" item={result.required} />
            {requiredNext[result.required.state] ? (
              <p className="text-caption text-ink-2">
                다음 할 일: {requiredNext[result.required.state]}
              </p>
            ) : null}
            <History title="선택 · 고객 이메일 인증" item={result.optional} />
          </>
        ) : null}
      </div>
    </Card>
  );
}

export function OfficeConsent({ officeId }: { officeId: number }) {
  const { operatorId, roles } = useOpsSession();
  const allowed = useHasOpsRole(OPS_WORK_ROLES);
  if (!allowed) return null;
  return <ConsentRead key={`${operatorId}:${officeId}:${roles.join(",")}`} officeId={officeId} />;
}
