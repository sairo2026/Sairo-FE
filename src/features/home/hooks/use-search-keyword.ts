"use client";

import { useEffect, useState } from "react";
import {
  ENTITY_SEARCH_DEBOUNCE_MS,
  ENTITY_SEARCH_MIN_LENGTH,
} from "@/shared/hooks/use-entity-search";

/**
 * 목록 검색어. 두 글자부터 입력이 멈추면 자동으로 찾고, 한 글자는 검색 버튼(Enter)을 눌러야 찾는다.
 * 검색어에는 고객 이름이나 전화번호가 들어갈 수 있어 주소에 넣지 않고 화면의 상태로만 둔다.
 */
export function useSearchKeyword() {
  const [text, setText] = useState("");
  const [keyword, setKeyword] = useState("");
  const term = text.trim();
  const isShort = term !== "" && term.length < ENTITY_SEARCH_MIN_LENGTH;
  useEffect(() => {
    const next = isShort ? "" : term;
    if (term === keyword || next === keyword) return;
    const timer = setTimeout(() => setKeyword(next), ENTITY_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term, isShort, keyword]);
  return {
    text,
    setText,
    /** 지금 목록에 적용한 검색어. */
    keyword,
    searchNow: () => setKeyword(term),
    hint:
      isShort && keyword !== term
        ? "두 글자부터 자동으로 찾습니다. 한 글자로 찾으려면 검색을 눌러 주세요."
        : undefined,
  };
}
