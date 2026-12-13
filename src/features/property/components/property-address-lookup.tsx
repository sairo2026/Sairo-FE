"use client";

import { useEffect, useRef, useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { SearchField } from "@/shared/components/ui/search-field";
import { searchPropertyAddresses, type AddressSearchResponse } from "../api/address-search.api";

export function PropertyAddressLookup({
  onSelect,
  onClose,
}: {
  onSelect: (address: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<AddressSearchResponse>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function update(value: string) {
    request.current?.abort();
    request.current = null;
    setQuery(value);
    setResult(undefined);
    setError(undefined);
    setBusy(false);
  }

  async function search() {
    const term = query.trim();
    if (!term || term.length > 100) {
      setError("도로명이나 지번을 100자 이내로 입력해 주세요.");
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setResult(undefined);
    setBusy(true);
    try {
      const response = await searchPropertyAddresses(term, controller.signal);
      if (request.current === controller) setResult(response);
    } catch {
      if (request.current === controller) {
        setError("지금은 주소를 검색할 수 없습니다. 매물 주소를 직접 입력해 주세요.");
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
        {error ? <FormAlert>{error}</FormAlert> : null}
        {result && !result.available ? (
          <FormNotice>지금은 주소를 검색할 수 없습니다. 매물 주소를 직접 입력해 주세요.</FormNotice>
        ) : null}
        {result?.available && result.items.length === 0 ? (
          <FormNotice>검색 결과가 없습니다. 다른 주소를 찾거나 직접 입력해 주세요.</FormNotice>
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
