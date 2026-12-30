"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { formatCount, formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createImportSession } from "../api/import-sessions.api";
import type { ImportSessionListItem } from "../api/import-sessions.api";
import type { LargeUploadLimits } from "../api/wire";
import { importSessionKeys, useImportSessions } from "../hooks/import-session-queries";
import { SESSION_NAME_MAX, largeUploadHint, sessionTitle } from "../model/import-session-copy";
import { describeMigrationError, isOutcomeUncertain } from "../model/messages";

/** 끝난 파일에 실패한 줄이 있는지. 모두 취소한 묶음의 옛 건수는 세지 않는다. */
function hasFailedRows({ summary }: Pick<ImportSessionListItem, "summary">): boolean {
  return summary.failedRows > 0 && summary.completed + summary.failed > 0;
}

function remainingWork({ summary }: ImportSessionListItem): string {
  const parts = [
    summary.waitingMapping > 0 && `열 연결 필요 ${summary.waitingMapping}개`,
    summary.ready > 0 && `실행 대기 ${summary.ready}개`,
    summary.executing > 0 && `실행 중 ${summary.executing}개`,
    summary.failed > 0 && `확인 필요 ${summary.failed}개`,
    // 실행을 마친 파일에도 실패한 줄이 남을 수 있다.
    hasFailedRows({ summary }) && `실패한 줄 ${formatCount(summary.failedRows)}건`,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(" · ");
  return summary.files === 0 ? "아직 파일이 없습니다." : "남은 파일이 없습니다.";
}

/** 여러 파일 묶음의 목록과 새로 만들기. 서버가 묶음을 받을 때만 그린다. */
export function ImportSessionsSection({
  canCreate,
  contracts,
  largeUpload,
}: {
  canCreate: boolean;
  /** 서버가 계약 파일을 받는지. */
  contracts: boolean;
  largeUpload: LargeUploadLimits | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [name, setName] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string>();
  const query = useImportSessions(page, true);
  const keys = useIdempotencyKeyHolder();

  const mutation = useMutation({
    mutationFn: (sessionName: string) =>
      createImportSession({
        name: sessionName,
        idempotencyKey: keys.keyFor({ name: sessionName }),
      }),
    onSuccess: (session) => {
      keys.discard();
      setError(undefined);
      router.push(`/import/sessions/${session.sessionId}`);
    },
    onError: async (caught) => {
      const uncertain = isOutcomeUncertain(caught);
      // 앞선 요청이 만들어졌는지 모르는 채 다른 이유로 거절될 수 있으므로, 만들어질 때까지 같은 이름에는 같은 키를 쓴다.
      setError(
        uncertain
          ? "묶음이 만들어졌는지 확인하지 못했습니다. 아래 목록에 있으면 그 묶음을 열고, 없으면 같은 이름으로 다시 눌러 주세요."
          : describeMigrationError(caught, "묶음을 만들지 못했습니다."),
      );
      await queryClient.invalidateQueries({ queryKey: importSessionKeys.all });
    },
  });

  const data = query.data;
  return (
    <section aria-labelledby="import-sessions-title" className="flex flex-col gap-4">
      <h2 id="import-sessions-title" className="text-h3 font-semibold text-ink">
        여러 파일 묶음
      </h2>
      <p className="text-caption text-ink-2">
        {contracts ? "고객, 매물, 계약" : "고객과 매물"} 파일을 한 묶음에 넣고, 열 연결을 마친
        파일부터 차례대로 실행합니다.
        {canCreate && !isReadOnly && largeUploadHint(largeUpload)
          ? " 큰 파일은 원본을 그대로 선택하면 자동으로 나누어 전송합니다."
          : null}
      </p>
      {canCreate && !isReadOnly ? (
        <div className="flex max-w-[640px] flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <TextField
              label="묶음 이름 (선택)"
              value={name}
              maxLength={SESSION_NAME_MAX}
              placeholder="예: 12월 자료 이전"
              onValueChange={setName}
            />
          </div>
          <Button
            variant="outlined"
            guardDoubleClick
            isLoading={mutation.isPending}
            onClick={() => mutation.mutate(name.trim())}
          >
            새 묶음 만들기
          </Button>
        </div>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {query.isError && !query.isFetching ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormAlert>묶음 목록을 불러오지 못했습니다.</FormAlert>
          <Button size="sm" variant="outlined" onClick={() => void query.refetch()}>
            묶음 다시 불러오기
          </Button>
        </div>
      ) : data === undefined ? (
        <p role="status" className="text-caption text-ink-2">
          묶음 목록을 불러오고 있습니다.
        </p>
      ) : data.items.length === 0 ? (
        <p className="text-caption text-ink-2">아직 만든 묶음이 없습니다.</p>
      ) : (
        <ul aria-label="여러 파일 묶음 목록" className="flex flex-col gap-3">
          {data.items.map((item) => (
            <li
              key={item.sessionId}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control border border-line px-4 py-3"
            >
              <div className="min-w-0 flex-1 basis-48">
                <TextLink href={`/import/sessions/${item.sessionId}`} className="break-all">
                  {sessionTitle(item.name)}
                </TextLink>
                <p className="text-caption text-ink-2">
                  파일 {item.summary.files}개 · {remainingWork(item)}
                </p>
                {hasFailedRows(item) ? (
                  <TextLink href={`/import/sessions/${item.sessionId}`}>
                    <span className="sr-only">{sessionTitle(item.name)}의 </span>
                    실패한 줄 확인
                  </TextLink>
                ) : null}
              </div>
              {item.status === "RUNNING" ? (
                <Badge tone="amber" statusGroup="progress">
                  실행 중
                </Badge>
              ) : null}
              <span className="text-caption text-ink-2">{formatSeoulDateTime(item.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {data && (page > 0 || data.hasNext) ? (
        <nav aria-label="묶음 목록 쪽 이동" className="flex gap-3">
          <Button
            size="sm"
            variant="ghost"
            disabled={page === 0}
            onClick={() => setPage((current) => Math.max(0, current - 1))}
          >
            이전
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!data.hasNext}
            onClick={() => setPage((current) => current + 1)}
          >
            다음
          </Button>
        </nav>
      ) : null}
    </section>
  );
}
