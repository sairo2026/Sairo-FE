"use client";

import { useEffect, useRef, useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { ApiError } from "@/shared/api/api-error";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import type { PropertyCountParams } from "../api/property.api";
import { collectDraftProperties } from "../model/bulk-activate";
import type { CollectedDrafts } from "../model/bulk-activate";
import { describePropertyError } from "../model/messages";

/** 지금 조건에 맞는 임시저장 매물을 모든 쪽에서 모은다. 아직 아무것도 바꾸지 않으므로 언제든 취소할 수 있다. */
export function CollectDraftsDialog({
  criteria,
  sort,
  tried,
  onCollected,
  onClose,
}: {
  criteria: PropertyCountParams;
  sort?: string;
  /** 앞서 등록하지 못한 매물. 오래전에 시도한 순서다. */
  tried: readonly number[];
  onCollected: (result: CollectedDrafts) => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [count, setCount] = useState(0);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [isEmpty, setIsEmpty] = useState(false);
  const latest = useRef({ criteria, sort, tried, onCollected });

  useEffect(() => {
    latest.current = { criteria, sort, tried, onCollected };
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    collectDraftProperties(latest.current.criteria, latest.current.sort, {
      signal,
      tried: latest.current.tried,
      onProgress: (next) => {
        if (!signal.aborted) setCount(next);
      },
    }).then(
      (result) => {
        if (signal.aborted) return;
        if (result.targets.length === 0) setIsEmpty(true);
        else latest.current.onCollected(result);
      },
      (error: unknown) => {
        if (!signal.aborted) setFailure({ error });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const error = failure?.error;
  return (
    <Modal
      size="notice"
      isOpen
      title={isEmpty ? "조건에 맞는 임시저장 매물이 없습니다." : "등록할 매물을 모으고 있습니다."}
      onClose={onClose}
      footer={
        <>
          <Button variant={isEmpty ? "submit" : "cancel"} onClick={onClose}>
            {isEmpty ? "확인" : "취소"}
          </Button>
          {failure ? (
            <WaitButton
              size="md"
              waitSeconds={error instanceof ApiError ? (error.retryAfterSeconds ?? 0) : 0}
              error={error}
              busy={false}
              label="다시 시도"
              busyLabel="다시 시도"
              onClick={() => {
                setFailure(null);
                setCount(0);
                setAttempt((current) => current + 1);
              }}
            />
          ) : null}
        </>
      }
    >
      {failure ? (
        <FormAlert>
          {describePropertyError(error, "매물을 모두 불러오지 못했습니다. 다시 시도해 주세요.")}
        </FormAlert>
      ) : isEmpty ? null : (
        <p role="status">
          임시저장 매물 {count.toLocaleString("ko-KR")}건을 확인했습니다. 아직 등록하지 않았습니다.
        </p>
      )}
    </Modal>
  );
}
