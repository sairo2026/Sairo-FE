"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { Combobox } from "@/shared/components/ui/combobox";
import type { ComboboxOption } from "@/shared/components/ui/combobox";
import { Modal } from "@/shared/components/ui/modal";
import { useAddressAutocomplete } from "../hooks/use-address-autocomplete";
import {
  ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS,
  useAddressSession,
} from "../model/address-rate-limit";
import {
  ADDRESS_EMPTY_COPY,
  ADDRESS_REJECTED_HINT_COPY,
  ADDRESS_RATE_LIMIT_WAIT_COPY,
  ADDRESS_TYPING_HINT_COPY,
  ADDRESS_UNAVAILABLE_COPY,
  splitAddressHighlights,
} from "../model/address-search";
import { PropertyAddressLookup } from "./property-address-lookup";

const STATIC_HINT =
  "도로명이나 지번을 입력하면 주소 후보가 나타납니다. 후보에 없으면 그대로 입력해 주세요.";

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {splitAddressHighlights(text, query).map((part, index) =>
        part.match ? (
          <mark key={index} className="rounded-sm bg-primary-soft px-0.5 font-semibold text-ink">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/**
 * 매물 기본 주소 입력. 입력 중에 서버 주소 목록에서 도로명·지번 후보를 보여 주고, 후보가 없거나 검색을 쓸 수 없어도
 * 입력한 주소를 그대로 쓸 수 있다. 후보를 골라도 주소가 검증된 것은 아니며(서버는 건물명·동·호·면적을 알려 주지 않는다)
 * 상세 주소 칸은 건드리지 않는다.
 *
 * 덮어쓰기 규칙: 비어 있는 칸에서 사용자가 직접 입력한 글자는 후보로 바로 바뀐다(그 글자가 검색어다). 입력을 시작하기
 * 전부터 칸에 있던 값(저장된 주소, 앞서 고른 주소)이 있고 고른 후보가 그 값과 다르면 바꾸기 전에 확인한다.
 * 대화상자(버튼) 검색은 검색어가 칸과 따로이므로 칸에 다른 값이 있으면 항상 확인한다.
 */
export function usePropertyAddressInput({
  value,
  onValueChange,
  error,
  disabled,
}: {
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}): { field: ReactNode; dialogs: ReactNode } {
  /** 사용자가 직접 친 글자. 칸의 값이 이 글자와 다르면(저장된 값·후보 선택·외부 변경) 검색어로 쓰지 않는다. */
  const [typed, setTyped] = useState("");
  /** 글자를 입력한 때의 세션 표식. 계정이 바뀌면(조회 캐시가 비워지면) 이전 계정에서 입력한 글자는 다시 입력하기 전까지 서버로 보내지 않는다. */
  const session = useAddressSession();
  const [typedSession, setTypedSession] = useState<object | null>(null);
  /** 현재 입력을 시작하기 전부터 칸에 있던 값. */
  const [baseline, setBaseline] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [isLookupOpen, setIsLookupOpen] = useState(false);

  const isTypedValue = typed !== "" && value === typed;
  const term = disabled || !isTypedValue ? "" : typed;
  const auto = useAddressAutocomplete(term, typedSession);
  const hasTerm = term.trim() !== "";

  function handleValueChange(next: string) {
    if (!isTypedValue) setBaseline(value);
    setTyped(next);
    setTypedSession(session);
    onValueChange(next);
  }

  function apply(address: string) {
    setPending(null);
    setTyped("");
    onValueChange(address);
  }

  function pick(address: string, previous: string) {
    if (previous.trim() !== "" && previous !== address) setPending(address);
    else apply(address);
  }

  const options: ComboboxOption[] = auto.items.map((item, index) => ({
    id: String(index),
    label: item.roadAddress,
    description: item.jibunAddress ? (
      <>
        지번 <Highlighted text={item.jibunAddress} query={term} />
      </>
    ) : undefined,
  }));

  let statusContent: ReactNode = null;
  let liveMessage = "";
  let inlineHint: string | undefined;
  if (hasTerm) {
    if (auto.check === "format" || auto.check === "too-long") {
      inlineHint = ADDRESS_TYPING_HINT_COPY[auto.check];
    } else if (auto.rateLimitError) {
      statusContent = (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{ADDRESS_RATE_LIMIT_WAIT_COPY}</span>
          <WaitButton
            waitSeconds={
              auto.rateLimitError.retryAfterSeconds ?? ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS
            }
            error={auto.rateLimitError}
            busy={auto.isFetching}
            label="다시 검색"
            busyLabel="검색 중"
            onClick={auto.retry}
          />
        </div>
      );
      liveMessage = "주소 검색 요청이 많아 잠시 기다리고 있습니다.";
    } else if (auto.isFetching) {
      statusContent = "주소를 찾는 중입니다.";
      liveMessage = "주소를 찾는 중입니다.";
    } else if (auto.failure?.kind === "format") {
      // 아직 덜 쓴 주소일 수 있다. 오류가 아니라 입력 도움말로만 보인다.
      inlineHint = ADDRESS_REJECTED_HINT_COPY;
    } else if (auto.failure) {
      const failure = auto.failure;
      statusContent = (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{failure.message}</span>
          {failure.retryable ? (
            <Button size="sm" variant="outlined" onClick={auto.retry}>
              다시 시도
            </Button>
          ) : null}
        </div>
      );
      liveMessage = failure.message;
    } else if (auto.isUnavailable) {
      inlineHint = ADDRESS_UNAVAILABLE_COPY;
      liveMessage = ADDRESS_UNAVAILABLE_COPY;
    } else if (auto.isEmpty) {
      inlineHint = ADDRESS_EMPTY_COPY;
      liveMessage = "주소 후보가 없습니다. 직접 입력할 수 있습니다.";
    } else if (auto.items.length > 0) {
      liveMessage = `주소 후보 ${auto.items.length}건. 위아래 화살표로 고르고 Enter로 선택합니다.`;
    }
  }

  const field = (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
      onKeyDown={(event) => {
        // 입력 중인 주소 칸의 Enter가 매물 저장으로 이어지지 않게 한다. 후보를 고르는 Enter는 콤보박스가 이미 처리했다.
        if (
          event.key === "Enter" &&
          !event.defaultPrevented &&
          event.target instanceof HTMLInputElement
        ) {
          event.preventDefault();
        }
      }}
    >
      {/* 공용 콤보박스의 바깥 요소는 최소 너비 제한이 없어 좁은 화면에서 칸 폭을 키우므로 한 번 감싼다. */}
      <div className="min-w-0">
        <Combobox
          label="매물 주소"
          placeholder="도로명 또는 지번 주소"
          hint={inlineHint ?? STATIC_HINT}
          value={value}
          onValueChange={handleValueChange}
          options={options}
          listLabel="주소 후보"
          onSelect={(option) => {
            const item = auto.items[Number(option.id)];
            if (item) pick(item.roadAddress, isTypedValue ? baseline : value);
          }}
          statusContent={statusContent}
          liveMessage={liveMessage}
          error={error}
        />
      </div>
      <Button
        className="w-fit sm:mt-7"
        variant="outlined"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setIsLookupOpen(true)}
      >
        주소 검색
      </Button>
    </div>
  );

  const dialogs = (
    <>
      {isLookupOpen ? (
        <PropertyAddressLookup
          onSelect={(address) => {
            setIsLookupOpen(false);
            pick(address, value);
          }}
          onClose={() => setIsLookupOpen(false)}
        />
      ) : null}
      {pending !== null ? (
        <Modal
          isOpen
          size="notice"
          title="입력된 주소를 바꿀까요?"
          onClose={() => setPending(null)}
          footer={
            <>
              <Button variant="cancel" onClick={() => setPending(null)}>
                그대로 두기
              </Button>
              <Button onClick={() => apply(pending)}>선택한 주소로 바꾸기</Button>
            </>
          }
        >
          <p className="mb-3 text-caption text-ink-2">
            이미 입력된 주소가 있어 바꾸기 전에 확인합니다. 상세 주소는 바뀌지 않습니다.
          </p>
          <dl className="flex flex-col gap-3 break-words">
            <div>
              <dt className="text-caption text-ink-2">현재 입력된 주소</dt>
              <dd className="text-body text-ink">{value}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-2">선택한 주소</dt>
              <dd className="text-body font-semibold text-ink">{pending}</dd>
            </div>
          </dl>
        </Modal>
      ) : null}
    </>
  );
  return { field, dialogs };
}
