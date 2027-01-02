"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import { applyTermEndDates } from "../api/migration.api";
import type { ImportRow } from "../api/wire";
import { migrationKeys } from "../hooks/migration-queries";
import { contractTermDate, needsContractEnd } from "../model/contract-end";
import { describeMigrationError, isOutcomeUncertain } from "../model/messages";

/**
 * 종료일이 없어 저장하지 못한 계약 줄 가운데, 사용자가 고른 줄에만 만기일이나 잔금일을 실제 종료일로 적어 둔다.
 * 날짜가 지났다고 끝난 계약으로 보지 않으므로 아무 줄도 미리 골라 두지 않는다.
 */
export function ContractEndDates({ batchId, rows }: { batchId: number; rows: ImportRow[] }) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const waiting = rows.filter(needsContractEnd);
  const choices = waiting.flatMap((row) => {
    const term = contractTermDate(row);
    return term ? [{ row, term }] : [];
  });
  const withoutDate = waiting.length - choices.length;
  const chosen = choices.map(({ row }) => row.rowNumber).filter((n) => picked.includes(n));

  const mutation = useMutation({
    mutationFn: (rowNumbers: number[]) => applyTermEndDates(batchId, rowNumbers),
    onSuccess: ({ applied, skipped }) => {
      setError(undefined);
      setPicked([]);
      setMessage(
        [
          applied > 0
            ? `${applied}줄에 실제 종료일을 저장했습니다. '실패한 줄만 다시 처리'를 눌러야 계약으로 가져옵니다.`
            : "종료일을 저장한 줄이 없습니다.",
          skipped > 0
            ? `${skipped}줄은 날짜가 오늘보다 늦거나 체결일보다 일러 바꾸지 않았습니다. 실제 종료일을 직접 적어 주세요.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    },
    onError: (caught) => {
      setMessage(undefined);
      setError(
        isOutcomeUncertain(caught)
          ? "종료일을 저장했는지 확인하지 못했습니다. 아래 줄의 상태를 확인한 뒤 남은 줄만 다시 골라 주세요."
          : describeMigrationError(caught, "종료일을 저장하지 못했습니다."),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: migrationKeys.rowsAll(batchId) }),
  });

  if (waiting.length === 0 && !message && !error) return null;
  return (
    <section
      aria-labelledby="contract-end-dates-title"
      className="flex min-w-0 flex-col gap-3 rounded-control border border-line bg-surface p-4"
    >
      <h3 id="contract-end-dates-title" className="text-body font-semibold text-ink">
        만기일을 실제 종료일로 쓰기
      </h3>
      {choices.length > 0 ? (
        <>
          <p className="text-caption text-ink-2">
            날짜가 지났다고 끝난 계약으로 처리하지 않습니다. 적힌 날에 실제로 끝난 계약만 골라
            주세요. 고른 줄은 끝난 계약으로 보고, 임대는 만기일을, 매매는 잔금일을 실제 종료일로
            저장합니다. 다른 날에 끝났거나 계속되는 계약은 아래 줄에서 직접 고쳐 주세요.
          </p>
          <fieldset className="flex min-w-0 flex-col">
            <legend className="sr-only">실제 종료일로 쓸 줄</legend>
            {choices.map(({ row, term }) => (
              <Checkbox
                key={row.rowNumber}
                label={`파일 ${row.rowNumber}행 · ${term.label} ${term.value}`}
                checked={chosen.includes(row.rowNumber)}
                disabled={mutation.isPending}
                onCheckedChange={(checked) =>
                  setPicked(
                    checked
                      ? [...chosen, row.rowNumber]
                      : chosen.filter((number) => number !== row.rowNumber),
                  )
                }
              />
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-3">
            {choices.length > 1 ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={mutation.isPending || chosen.length === choices.length}
                onClick={() => setPicked(choices.map(({ row }) => row.rowNumber))}
              >
                보이는 {choices.length}줄 모두 고르기
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outlined"
              disabled={chosen.length === 0}
              guardDoubleClick
              isLoading={mutation.isPending}
              onClick={() => mutation.mutate(chosen)}
            >
              고른 줄에 종료일 저장
            </Button>
          </div>
        </>
      ) : null}
      {withoutDate > 0 ? (
        <p className="text-caption text-ink-2">
          {withoutDate}줄은 만기일이나 잔금일이 없습니다. 실제 종료일을 직접 적어 주세요.
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-caption font-semibold text-primary">
          {message}
        </p>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
    </section>
  );
}
