"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox } from "@/shared/components/ui/select-field";
import { diffLayout, isDefaultLayout, isItemVisible, orderItems } from "./item-layout";
import type { DraftItem, ItemLayout, LayoutChange } from "./item-layout";
import type { SaveResult } from "./use-item-layout";

export type LayoutItem = { key: string; label: string };

type SettingsProps = {
  buttonLabel: string;
  title: string;
  items: readonly LayoutItem[];
  fixedKeys: readonly string[];
  layout: ItemLayout;
  /** 지금 보이는 설정의 버전. 읽지 못했으면 null이다. */
  version: number | null;
  onSave: (change: LayoutChange) => Promise<SaveResult>;
  onReset: (shownVersion: number | null) => Promise<SaveResult>;
};

const RESULT_COPY: Record<SaveResult, string> = {
  synced: "저장했습니다. 다른 기기에서도 같은 모양으로 보입니다.",
  device: "지금은 사무소가 읽기 전용이라 이 기기에만 적용했습니다.",
  changed:
    "다른 기기에서 먼저 바꾼 설정을 불러왔습니다. 처음 상태로 되돌리려면 설정을 열어 다시 선택해 주세요.",
};

function LayoutDialog({
  title,
  items,
  fixedKeys,
  layout,
  version,
  onSave,
  onReset,
  onClose,
  onDone,
}: Omit<SettingsProps, "buttonLabel"> & {
  onClose: () => void;
  onDone: (result: SaveResult) => void;
}) {
  // 여는 순간의 배치와 비교해 이번에 바꾼 것만 저장한다.
  const [initial] = useState<DraftItem[]>(() =>
    orderItems(items, layout, fixedKeys)
      .filter((item) => !fixedKeys.includes(item.key))
      .map((item) => ({ key: item.key, isVisible: isItemVisible(item.key, layout, fixedKeys) })),
  );
  const [shownVersion] = useState(version);
  const [draft, setDraft] = useState(initial);
  const [moved, setMoved] = useState("");
  const [hasFailed, setHasFailed] = useState(false);
  const [pending, setPending] = useState<"save" | "reset" | null>(null);
  const { change, isChanged } = diffLayout(initial, draft);
  const labelOf = (key: string) => items.find((item) => item.key === key)?.label ?? key;
  const fixed = items.filter((item) => fixedKeys.includes(item.key));

  function toggle(key: string, isVisible: boolean) {
    setDraft((previous) =>
      previous.map((item) => (item.key === key ? { ...item, isVisible } : item)),
    );
  }

  function move(index: number, step: -1 | 1) {
    const item = draft[index];
    const target = index + step;
    if (!item || target < 0 || target >= draft.length) return;
    const next = draft.filter((other) => other.key !== item.key);
    next.splice(target, 0, item);
    setDraft(next);
    setMoved(`${labelOf(item.key)} 순서를 ${target + 1}번째로 옮겼습니다.`);
  }

  async function run(kind: "save" | "reset", action: () => Promise<SaveResult>) {
    setHasFailed(false);
    setPending(kind);
    try {
      onDone(await action());
    } catch {
      setHasFailed(true);
      setPending(null);
    }
  }

  return (
    <Modal
      isOpen
      title={title}
      size="form"
      onClose={() => {
        if (pending === null) onClose();
      }}
      footer={
        <>
          <Button variant="neutral" size="form" disabled={pending !== null} onClick={onClose}>
            닫기
          </Button>
          <Button
            size="form"
            isLoading={pending === "save"}
            disabled={!isChanged || pending === "reset"}
            onClick={() => void run("save", () => onSave(change))}
          >
            저장
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>
          보일 항목을 고르고 순서를 바꿉니다. 나에게만 적용되고 다른 구성원의 화면은 그대로입니다.
        </p>
        {fixed.length > 0 ? (
          <p className="text-caption text-ink-2">
            항상 제자리에 보이는 항목: {fixed.map((item) => item.label).join(", ")}
          </p>
        ) : null}
        <ul aria-label="항목 순서" className="flex flex-col">
          {draft.map((item, index) => (
            <li
              key={item.key}
              className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-b-0"
            >
              <Checkbox
                label={labelOf(item.key)}
                checked={item.isVisible}
                disabled={pending !== null}
                onCheckedChange={(checked) => toggle(item.key, checked)}
              />
              <span className="flex shrink-0 gap-2">
                <Button
                  variant="outlined"
                  size="sm"
                  aria-label={`${labelOf(item.key)} 위로`}
                  isSoftDisabled={index === 0 || pending !== null}
                  onClick={() => move(index, -1)}
                >
                  위로
                </Button>
                <Button
                  variant="outlined"
                  size="sm"
                  aria-label={`${labelOf(item.key)} 아래로`}
                  isSoftDisabled={index === draft.length - 1 || pending !== null}
                  onClick={() => move(index, 1)}
                >
                  아래로
                </Button>
              </span>
            </li>
          ))}
        </ul>
        <p role="status" className="sr-only">
          {moved}
        </p>
        {isDefaultLayout(layout) ? null : (
          <div>
            <Button
              variant="outlined"
              size="sm"
              isLoading={pending === "reset"}
              disabled={pending === "save"}
              onClick={() => void run("reset", () => onReset(shownVersion))}
            >
              처음 상태로 되돌리기
            </Button>
          </div>
        )}
        {hasFailed ? (
          <FormAlert>설정을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.</FormAlert>
        ) : null}
      </div>
    </Modal>
  );
}

/** 설정 창을 여는 단추와 저장 결과. */
export function LayoutSettings({ buttonLabel, ...dialog }: SettingsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [result, setResult] = useState<SaveResult>();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outlined"
        size="sm"
        onClick={() => {
          setResult(undefined);
          setIsOpen(true);
        }}
      >
        {buttonLabel}
      </Button>
      <p role="status" className="text-caption text-ink-2">
        {result ? RESULT_COPY[result] : null}
      </p>
      {isOpen ? (
        <LayoutDialog
          {...dialog}
          onClose={() => setIsOpen(false)}
          onDone={(next) => {
            setResult(next);
            setIsOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
