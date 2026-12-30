"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { formatCount } from "@/shared/lib/format";
import {
  isSessionPrincipalPending,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { returnReport } from "../model/return-report";

export function ReturnCounts({ exportId }: { exportId: number }) {
  const [report, setReport] = useState<ReturnType<typeof returnReport>>();
  const [message, setMessage] = useState("");
  const pending = useRef<FileReader | null>(null);
  const epoch = readTabPrincipalEpoch("member");
  useLayoutEffect(() => {
    const clear = () => {
      const before = pending.current;
      pending.current = null;
      before?.abort();
      setReport(undefined);
      setMessage("");
    };
    const hide = () => {
      if (document.visibilityState === "hidden") clear();
    };
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("pagehide", clear);
      document.removeEventListener("visibilitychange", hide);
      const before = pending.current;
      pending.current = null;
      before?.abort();
    };
  }, []);
  function inspect(file: File | undefined) {
    const before = pending.current;
    pending.current = null;
    before?.abort();
    setReport(undefined);
    setMessage("");
    if (!file) return;
    if (file.name.toLowerCase() !== "manifest.json" || !file.size) {
      setMessage("전체 자료 ZIP을 푼 폴더에서 manifest.json을 선택해 주세요.");
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setMessage(
        "이 기기에서 집계 파일을 읽기에 너무 큽니다. 받은 ZIP은 그대로 보관하고 지원을 요청해 주세요.",
      );
      return;
    }
    const reader = new FileReader();
    pending.current = reader;
    const failure =
      "이 내보내기의 집계를 확인할 수 없습니다. 같은 ZIP의 원본 집계 파일인지 확인해 주세요.";
    reader.onloadend = () => {
      if (reader !== pending.current) return;
      pending.current = null;
      if (
        document.visibilityState !== "visible" ||
        readTabPrincipalEpoch("member") !== epoch ||
        isSessionPrincipalPending("member")
      )
        return;
      try {
        if (reader.error || typeof reader.result !== "string") throw new Error();
        setReport(returnReport(JSON.parse(reader.result), exportId));
      } catch {
        setMessage(failure);
      }
    };
    try {
      reader.readAsText(file, "utf-8");
    } catch {
      pending.current = null;
      setMessage(failure);
    }
  }
  return (
    <details className="rounded-control border border-line p-4 text-caption text-ink-2">
      <summary className="cursor-pointer font-semibold text-ink">
        전체 회수본의 재반입 건수 확인
      </summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3 break-words">
        <p>
          내려받은 ZIP을 풀고 manifest.json을 선택하세요. 이 기기에서 집계만 읽고 파일은 전송하지
          않습니다. 파일 내용이나 실제 반입 결과는 별도로 확인해야 합니다.
        </p>
        <label className="flex min-w-0 flex-col gap-2">
          집계 파일 선택
          <input
            className="w-full min-w-0 max-w-full"
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              inspect(file);
            }}
          />
        </label>
        {message ? <FormAlert>{message}</FormAlert> : null}
        {report ? (
          <div className="flex flex-col gap-3" role="status">
            <p>
              CSV 기준 고객 {formatCount(report.customers)}건 · 매물{" "}
              {formatCount(report.properties)}건
            </p>
            <p>
              첨부 포함 {formatCount(report.included)}건 · 누락 {formatCount(report.missing)}건
            </p>
            {report.missing > 0 ? (
              <FormAlert>누락된 첨부가 있습니다. 원본을 보관하고 지원을 요청해 주세요.</FormAlert>
            ) : null}
            {!report.sheets ? (
              <p>이 집계에는 재반입용 엑셀 기록이 없습니다. 표별 CSV를 확인하세요.</p>
            ) : (
              <>
                <p>
                  재반입용 엑셀 {formatCount(report.volumes)}개 · reimport 폴더의 번호 순서대로 같은
                  출처 이름을 쓰고 자료 종류에 맞는 시트를 선택하세요.
                </p>
                {report.sheets.map((sheet) => (
                  <section key={sheet.label}>
                    <p className="font-semibold text-ink">
                      {sheet.label} · 반입용 {formatCount(sheet.written)}건 · 제외{" "}
                      {formatCount(sheet.skipped)}건
                    </p>
                    {sheet.reasons.map((item) => (
                      <p key={item.label}>
                        {item.label} {formatCount(item.value)}건
                      </p>
                    ))}
                    <details>
                      <summary className="cursor-pointer">
                        열별 셀 기록 행 수(빈 문자열 포함)
                      </summary>
                      <ul>
                        {sheet.columns.map((column) => (
                          <li key={column.title}>
                            {column.title} {formatCount(column.present)}건
                          </li>
                        ))}
                      </ul>
                    </details>
                  </section>
                ))}
                <p>
                  엑셀에는 고객 7열과 매물 16열만 담깁니다. 거래 금액, 관계, 상태, 담당자와 첨부는
                  자동 복원되지 않습니다. CSV와 첨부가 포함된 원본 ZIP을 보관하세요.
                </p>
              </>
            )}
          </div>
        ) : null}
      </div>
    </details>
  );
}
