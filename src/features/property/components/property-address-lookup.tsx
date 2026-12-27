"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { SearchField } from "@/shared/components/ui/search-field";
import { searchPropertyAddresses, type AddressSearchResponse } from "../api/address-search.api";
import {
  ADDRESS_EMPTY_COPY,
  ADDRESS_SEARCH_CHECK_COPY,
  ADDRESS_UNAVAILABLE_COPY,
  checkAddressQuery,
  describeAddressSearchFailure,
} from "../model/address-search";
import type { AddressSearchFailure } from "../model/address-search";
import {
  ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS,
  trackAddressSearch,
  useAddressRateLimit,
} from "../model/address-rate-limit";

function FailureNotice({
  failure,
  error,
  failureKey,
  busy,
  onRetry,
}: {
  failure: AddressSearchFailure;
  /** 대기를 알려 준 429 오류. 있으면 처음 본 시각부터 남은 초를 센다. */
  error: unknown;
  failureKey: number;
  busy: boolean;
  onRetry: () => Promise<void>;
}) {
  const content = (
    <span className="flex flex-wrap items-center justify-between gap-3">
      <span>{failure.message}</span>
      {failure.retryable ? (
        <WaitButton
          key={failureKey}
          waitSeconds={
            failure.kind === "rate-limited"
              ? (failure.retryAfterSeconds ?? ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS)
              : 0
          }
          error={failure.kind === "rate-limited" ? error : undefined}
          busy={busy}
          label="다시 검색"
          busyLabel="검색 중"
          onClick={() => void onRetry()}
        />
      ) : null}
    </span>
  );
  // 요청이 많아 기다리는 안내는 입력 잘못이 아니므로 경고가 아닌 안내로 보인다.
  return failure.kind === "rate-limited" ? (
    <FormNotice>{content}</FormNotice>
  ) : (
    <FormAlert>{content}</FormAlert>
  );
}

/**
 * 버튼으로 주소를 찾는 대화상자. 입력 중 자동 추천이 없거나 쓸 수 없을 때도 같은 후보를 고를 수 있게 남겨 둔다.
 * 후보는 서버 주소 목록에서 온 도로명·지번 기본 주소뿐이며, 고른다고 주소가 검증된 것은 아니다.
 */
export function PropertyAddressLookup({
  onSelect,
  onClose,
}: {
  onSelect: (address: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<AddressSearchResponse>();
  const [failure, setFailure] = useState<AddressSearchFailure>();
  const [rejection, setRejection] = useState<string>();
  const [failureError, setFailureError] = useState<unknown>();
  const [failureKey, setFailureKey] = useState(0);
  const rateLimit = useAddressRateLimit();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function update(value: string) {
    request.current?.abort();
    request.current = null;
    setQuery(value);
    setResult(undefined);
    setFailure(undefined);
    setRejection(undefined);
    setBusy(false);
  }

  async function search() {
    const term = query.trim();
    const check = checkAddressQuery(term);
    if (check !== "ok") {
      setRejection(ADDRESS_SEARCH_CHECK_COPY[check]);
      return;
    }
    // 입력 중 추천이나 앞선 검색이 429를 받았다면 서버가 알려 준 시간 동안은 다시 묻지 않는다.
    const waiting = rateLimit.error ? describeAddressSearchFailure(rateLimit.error) : null;
    if (rateLimit.error && waiting) {
      setRejection(undefined);
      setResult(undefined);
      setFailure(waiting);
      setFailureError(rateLimit.error);
      setFailureKey((key) => key + 1);
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRejection(undefined);
    setFailure(undefined);
    setResult(undefined);
    setBusy(true);
    try {
      const response = await trackAddressSearch(queryClient, () =>
        searchPropertyAddresses(term, controller.signal),
      );
      if (request.current === controller) setResult(response);
    } catch (caught) {
      const described = describeAddressSearchFailure(caught);
      if (request.current === controller && described) {
        setFailure(described);
        setFailureError(caught);
        setFailureKey((key) => key + 1);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Modal
      isOpen
      title="기본 주소 검색"
      size="form"
      onClose={onClose}
      footer={
        <Button variant="outlined" onClick={onClose}>
          주소 직접 입력
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          도로명 또는 지번으로 찾을 수 있습니다. 동·호수는 상세 주소 칸에 입력해 주세요.
        </p>
        <SearchField
          label="찾을 도로명 또는 지번"
          value={query}
          onValueChange={update}
          onSearch={() => void search()}
        />
        {busy ? <p role="status">주소를 찾는 중입니다.</p> : null}
        {rejection ? <FormAlert>{rejection}</FormAlert> : null}
        {failure ? (
          <FailureNotice
            failure={failure}
            error={failureError}
            failureKey={failureKey}
            busy={busy}
            onRetry={search}
          />
        ) : null}
        {result && !result.available ? <FormNotice>{ADDRESS_UNAVAILABLE_COPY}</FormNotice> : null}
        {result?.available && result.items.length === 0 ? (
          <FormNotice>{ADDRESS_EMPTY_COPY}</FormNotice>
        ) : null}
        {result?.available && result.items.length > 0 ? (
          <ul aria-label="주소 검색 결과" className="flex flex-col gap-3">
            {result.items.map(({ roadAddress, jibunAddress }, index) => (
              <li
                key={`${roadAddress}-${jibunAddress ?? ""}-${index}`}
                className="flex flex-col items-start gap-1 rounded-control border border-line p-3 text-body text-ink"
              >
                <p className="break-words">도로명 {roadAddress}</p>
                {jibunAddress ? <p className="break-words">지번 {jibunAddress}</p> : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outlined"
                    aria-label={`도로명 주소 선택 ${roadAddress}`}
                    onClick={() => onSelect(roadAddress)}
                  >
                    도로명 주소 선택
                  </Button>
                  {jibunAddress ? (
                    <Button
                      size="sm"
                      variant="outlined"
                      aria-label={`지번 주소 선택 ${jibunAddress}`}
                      onClick={() => onSelect(jibunAddress)}
                    >
                      지번 주소 선택
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Modal>
  );
}
