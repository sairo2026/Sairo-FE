import { Card } from "@/shared/components/ui/card";
import { formatSeoulDate } from "@/shared/lib/format";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { splitDocumentTables } from "../model/document-tables";
import { fillDocumentPlaceholders } from "../model/document-placeholders";

type DocumentBodyProps = {
  title: string;
  version: string;
  effectiveAt?: string | null;
  body: string;
};

/** 서버가 게시한 문서 본문을 줄바꿈만 살려 보여 준다. `{버전}`·`{시행일}` 자리만 제목 아래 줄과 같은 값으로 채우고 `|` 표는 표로 그린다(수탁사 요약 표). */
function DocumentBody({ title, version, effectiveAt, body }: DocumentBodyProps) {
  // 날짜를 읽지 못해 "-"가 나오면 본문에는 날짜를 지어내지 않고 "시행일 미정"으로 쓴다.
  const formattedDate = effectiveAt ? formatSeoulDate(effectiveAt) : null;
  const effectiveDate = formattedDate && formattedDate !== "-" ? formattedDate : null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-ink">{title}</h3>
      <p className="text-caption text-ink-2">
        버전 {version}
        {effectiveAt ? ` · 시행 ${formatSeoulDate(effectiveAt)}` : ""}
      </p>
      <div
        role="region"
        aria-label={`${title} 본문`}
        tabIndex={0}
        className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-control border border-line px-4 py-3 text-caption text-ink focus-visible:outline-2 focus-visible:outline-primary"
      >
        {splitDocumentTables(
          fillDocumentPlaceholders(body, {
            version,
            effectiveDate,
          }),
        ).map((segment, index) =>
          segment.kind === "text" ? (
            <p key={index} className="whitespace-pre-wrap break-words">
              {segment.text}
            </p>
          ) : (
            <div key={index} className="my-2 overflow-x-auto">
              <table className="min-w-max border-collapse text-left">
                <thead>
                  <tr>
                    {segment.header.map((cell, column) => (
                      <th
                        key={column}
                        scope="col"
                        className="border border-line bg-primary-soft px-2 py-1 font-semibold"
                      >
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {segment.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, column) => (
                        <td key={column} className="border border-line px-2 py-1 align-top">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

export function SubprocessingDocuments({ status }: { status: SubprocessingStatus }) {
  const current = status.current;
  return (
    <Card title={COPY.documentsCard}>
      {current ? (
        <div className="flex flex-col gap-6">
          <DocumentBody
            title={COPY.noticeDocument}
            version={current.noticeVersion}
            effectiveAt={current.noticeEffectiveAt}
            body={current.noticeBody}
          />
          <DocumentBody
            title={COPY.providerListDocument}
            version={current.providerListVersion}
            effectiveAt={current.providerListEffectiveAt}
            body={current.providerListBody}
          />
        </div>
      ) : (
        <p className="text-caption text-ink-2">{COPY.documentsEmpty}</p>
      )}
    </Card>
  );
}
