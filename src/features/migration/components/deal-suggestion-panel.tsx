"use client";

import { useState } from "react";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import type { DealProposal, DealSuggestion } from "../model/deal-suggestion";

function Comparison({ caption, items }: { caption: string; items: DealProposal[] }) {
  return (
    <div className="overflow-x-auto rounded-control border border-line bg-white">
      <table className="w-full min-w-[32rem] border-collapse text-left text-caption">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface">
          <tr>
            {["원본 열", "지금", "연결하면"].map((column) => (
              <th key={column} scope="col" className="px-3 py-2 font-semibold text-ink">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.column} className="border-t border-line align-top">
              <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">
                {item.column}
              </th>
              <td className="px-3 py-2 text-ink-2">
                {item.samples.map(({ before }) => (
                  <span key={before} className="block">
                    {before}
                  </span>
                ))}
              </td>
              <td className="px-3 py-2 text-ink">
                {item.samples.map(({ before, after }) => (
                  <span key={before} className="block">
                    {item.label} {after}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 거래 조건과 담당자 열을 제안한다. 사용자가 바뀌는 내용을 보고 고르기 전에는 아무 열도 연결하지 않는다. */
export function DealSuggestionPanel({
  suggestion,
  preserves,
  disabled,
  onApply,
}: {
  suggestion: DealSuggestion;
  /** 연결하지 않은 열이 메모에 남는 서버인지. */
  preserves: boolean;
  disabled: boolean;
  onApply: (items: DealProposal[]) => void;
}) {
  const [withDeal, setWithDeal] = useState(false);
  const [withManager, setWithManager] = useState(false);
  const { deal, manager, held } = suggestion;
  if (deal.length === 0 && manager === null && held.length === 0) return null;
  const picked = [...(withDeal ? deal : []), ...(withManager && manager !== null ? [manager] : [])];
  return (
    <section
      aria-labelledby="deal-suggestion-title"
      className="flex flex-col gap-4 rounded-control border border-line bg-surface p-4"
    >
      <h3 id="deal-suggestion-title" className="text-body font-semibold text-ink">
        거래 조건과 담당자 연결
      </h3>
      <p className="text-caption text-ink-2">
        아직 연결하지 않았습니다. 지금은{" "}
        {preserves ? "원본 값이 매물 메모에 남습니다." : "원본 값을 가져오지 않습니다."} 샘플 값이
        어떻게 바뀌는지 확인하고 연결할 항목을 골라 주세요.
      </p>
      {deal.length > 0 ? (
        <div className="flex flex-col gap-2">
          <Comparison caption="거래 조건으로 연결할 열" items={deal} />
          <p className="text-caption text-ink-2">
            매물과 함께 거래 조건을 등록합니다. 한 칸에 매매/전세처럼 둘 이상 적힌 줄이나 필요한
            금액이 없는 줄은 오류가 되어 저장하지 않습니다.
          </p>
          <Checkbox
            label="위 내용대로 거래 조건을 연결합니다"
            checked={withDeal}
            onCheckedChange={setWithDeal}
            disabled={disabled}
          />
        </div>
      ) : null}
      {manager !== null ? (
        <div className="flex flex-col gap-2">
          <Comparison caption="담당자로 연결할 열" items={[manager]} />
          <p className="text-caption text-ink-2">
            사무소의 대표나 중개사 직원 이름과 같아야 합니다. 없는 이름이거나 이름이 같은 사람이
            있으면 그 줄은 오류가 되고, 빈칸은 실행할 때 고른 담당자로 저장합니다.
          </p>
          <Checkbox
            label="위 내용대로 담당자를 연결합니다"
            checked={withManager}
            onCheckedChange={setWithManager}
            disabled={disabled}
          />
        </div>
      ) : null}
      {deal.length > 0 || manager !== null ? (
        <div>
          <Button
            variant="outlined"
            disabled={disabled || picked.length === 0}
            onClick={() => {
              setWithDeal(false);
              setWithManager(false);
              onApply(picked);
            }}
          >
            고른 항목 연결
          </Button>
        </div>
      ) : null}
      {held.length > 0 ? (
        <FormNotice announce={false}>
          <span className="block font-semibold">확실하지 않아 제안하지 않은 열</span>
          {held.map((item) => (
            <span key={item.column} className="block">
              {item.column} · {item.reason}
            </span>
          ))}
          <span className="block">필요하면 아래 표에서 직접 연결해 주세요.</span>
        </FormNotice>
      ) : null}
    </section>
  );
}
