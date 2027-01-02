"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { Checkbox } from "@/shared/components/ui/select-field";
import { activationKey, undoActivation } from "../api/property-activation.api";
import type { ActivationRow } from "../api/property-activation.api";
import { ACTIVATION_UNDO_TEXT } from "../model/labels";

/** 이 묶음에서 활성 등록한 매물을 임시저장으로 되돌린다. 서버가 지금 되돌릴 수 있다고 답한 매물만 고를 수 있다. */
export function UndoActivation({
  batchId,
  officeId,
  rows,
  disabled,
}: {
  batchId: number;
  officeId: number;
  rows: readonly ActivationRow[];
  disabled: boolean;
}) {
  const client = useQueryClient();
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [isAsking, setAsking] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const chosen = rows.filter((row) => picked.has(row.propertyId));
  const undo = useMutation({
    mutationKey: activationKey(officeId, batchId),
    retry: false,
    mutationFn: (targets: readonly ActivationRow[]) => undoActivation(batchId, targets),
    onMutate: () => {
      setNotice(undefined);
      setProblems([]);
    },
    onSuccess: ({ items }, targets) => {
      const restored = items.filter((item) => item.status === "RESTORED").length;
      setNotice(`${restored}건을 임시저장으로 되돌렸습니다.`);
      setProblems(
        items
          .filter((item) => item.status !== "RESTORED")
          .map((item) => {
            const name = targets.find((row) => row.propertyId === item.propertyId)?.name ?? "매물";
            return `${name}: ${ACTIVATION_UNDO_TEXT[item.status] ?? "되돌리지 못했습니다. 매물 상세에서 확인해 주세요."}`;
          }),
      );
    },
    onError: () =>
      setProblems([
        "되돌린 결과를 확인하지 못했습니다. 다시 보내기 전에 최신 매물 상태를 확인해 주세요.",
      ]),
    onSettled: async () => {
      setAsking(false);
      setPicked(new Set());
      // 한 건씩 처리하므로 실패 응답에도 일부는 이미 되돌아갔을 수 있다.
      await Promise.all([
        client.invalidateQueries({ queryKey: activationKey(officeId, batchId) }),
        client.invalidateQueries({ queryKey: propertyKeys.all }),
      ]);
    },
  });

  if (rows.length === 0 && !notice && problems.length === 0) return null;
  return (
    <section aria-label="활성 등록 되돌리기" className="grid gap-3">
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {problems.length > 0 ? (
        <FormAlert>
          {problems.map((problem) => (
            <span key={problem} className="block">
              {problem}
            </span>
          ))}
        </FormAlert>
      ) : null}
      {rows.length > 0 ? (
        <>
          <p className="text-caption text-ink-2">
            잘못 활성 등록했다면 임시저장으로 되돌릴 수 있습니다. 등록한 뒤 고쳤거나 방문·계약에 쓴
            매물은 되돌릴 수 없어 여기에 나오지 않습니다.
          </p>
          <ul className="grid gap-2">
            {rows.map((row) => (
              <li key={row.propertyId}>
                <Checkbox
                  label={`${row.name} 되돌리기`}
                  checked={picked.has(row.propertyId)}
                  disabled={disabled || undo.isPending}
                  onCheckedChange={(checked) =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (checked) next.add(row.propertyId);
                      else next.delete(row.propertyId);
                      return next;
                    })
                  }
                />
              </li>
            ))}
          </ul>
          <div>
            <Button
              variant="outlined"
              disabled={disabled || undo.isPending || chosen.length === 0}
              onClick={() => setAsking(true)}
            >
              선택한 {chosen.length}건 임시저장으로 되돌리기
            </Button>
          </div>
        </>
      ) : null}
      <ConfirmDialog
        isOpen={isAsking}
        title="활성 등록 되돌리기"
        message={`${chosen.length}건을 임시저장으로 되돌립니다. 활성 등록할 때 채운 주소와 담당자는 비워지며 매물은 삭제되지 않습니다.`}
        confirmLabel="되돌리기"
        isPending={undo.isPending}
        onConfirm={() => undo.mutate(chosen)}
        onCancel={() => setAsking(false)}
      />
    </section>
  );
}
