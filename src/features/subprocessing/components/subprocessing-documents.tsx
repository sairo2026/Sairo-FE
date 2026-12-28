import { Card } from "@/shared/components/ui/card";
import { TableScroll } from "@/shared/components/ui/table-scroll";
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
  businessName?: string | null;
};

/** 게시 원문은 그대로 두고 제목으로 시작하는 행만 표시용으로 구분한다. */
function DocumentText({ text }: { text: string }) {
  return text.split(/^(?=#{1,6}[ \t]+\S)/m).map((part, index) => {
    const heading = /^(#{1,6})[ \t]+([^\r\n]+)/.exec(part);
    const body = heading ? part.slice(heading[0].length).trimStart() : part;
    const Heading = (heading?.[1]?.length ?? 0) > 3 ? "h5" : "h4";
    return (
      <div key={index} className="flex flex-col gap-1">
        {heading ? <Heading className="text-body font-semibold">{heading[2]}</Heading> : null}
        {body ? <p className="whitespace-pre-wrap">{body}</p> : null}
      </div>
    );
  });
}

function DocumentBody({ title, version, effectiveAt, body, businessName }: DocumentBodyProps) {
  // 날짜를 읽지 못해 "-"가 나오면 본문에는 날짜를 지어내지 않고 "시행일 미정"으로 쓴다.
  const formattedDate = effectiveAt ? formatSeoulDate(effectiveAt) : null;
  const effectiveDate = formattedDate && formattedDate !== "-" ? formattedDate : null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-body font-semibold text-ink">{title}</h3>
      <p className="text-caption text-ink-2">
        버전 {version}
        {effectiveAt ? ` · 시행 ${formatSeoulDate(effectiveAt)}` : ""}
      </p>
      <div
        role="region"
        aria-label={`${title} 본문`}
        tabIndex={0}
        className="flex max-h-80 min-w-0 flex-col gap-3 overflow-y-auto rounded-control border border-line px-4 py-3 text-caption leading-6 text-ink [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-primary"
      >
        {splitDocumentTables(
          fillDocumentPlaceholders(body, {
            version,
            effectiveDate,
            businessName,
          }),
        ).map((segment, index) =>
          segment.kind === "text" ? (
            <DocumentText key={index} text={segment.text} />
          ) : (
            <TableScroll key={index} label={`${title} 표`}>
              <table className="w-full border-collapse text-left">
                <caption className="sr-only">{title} 표</caption>
                <thead>
                  <tr>
                    {segment.header.map((cell, column) => (
                      <th
                        key={column}
                        scope="col"
                        className="min-w-28 border border-line bg-primary-soft px-3 py-2 font-semibold"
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
                        <td key={column} className="border border-line px-3 py-2 align-top">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          ),
        )}
      </div>
    </div>
  );
}

export function SubprocessingDocuments({
  status,
  businessName,
}: {
  status: SubprocessingStatus;
  businessName?: string | null;
}) {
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
            businessName={businessName}
          />
          <DocumentBody
            title={COPY.providerListDocument}
            version={current.providerListVersion}
            effectiveAt={current.providerListEffectiveAt}
            body={current.providerListBody}
            businessName={businessName}
          />
        </div>
      ) : (
        <p className="text-caption text-ink-2">{COPY.documentsEmpty}</p>
      )}
    </Card>
  );
}
