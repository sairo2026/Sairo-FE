import { Card } from "@/shared/components/ui/card";
import { TableScroll } from "@/shared/components/ui/table-scroll";
import { LegalMarkdownList } from "@/shared/legal/legal-markdown";
import { parseMarkdown } from "@/shared/legal/markdown";
import { cn } from "@/shared/lib/cn";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { shownDocuments } from "../model/consent-readiness";
import type { ShownDocument } from "../model/consent-readiness";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { splitDocumentTables } from "../model/document-tables";

/** 제목 아래 본문. 번호·글머리 목록은 목록으로, 나머지는 줄바꿈을 살린 글로 그린다. */
function DocumentParagraphs({ text }: { text: string }) {
  return parseMarkdown(text).map((block, index) => {
    if (block.type === "list") return <LegalMarkdownList key={index} block={block} />;
    if (block.type === "rule") return <hr key={index} className="border-line" />;
    if (block.type === "heading") {
      return (
        <h5 key={index} className="text-body font-semibold">
          {block.text}
        </h5>
      );
    }
    // 표는 앞 단계에서 이미 나눴다. 그래도 남은 표가 있으면 버리지 않고 글자로 보여 준다.
    const lines =
      block.type === "table"
        ? [block.header, ...block.rows].map((row) => row.join(" | "))
        : block.lines;
    return (
      <p key={index} className="whitespace-pre-line">
        {lines.join("\n")}
      </p>
    );
  });
}

/** 게시 원문은 그대로 두고 제목으로 시작하는 행만 표시용으로 구분한다. */
function DocumentText({ text }: { text: string }) {
  return text.split(/^(?=#{1,6}[ \t]+\S)/m).map((part, index) => {
    const heading = /^(#{1,6})[ \t]+([^\r\n]+)/.exec(part);
    const body = heading ? part.slice(heading[0].length) : part;
    const Heading = (heading?.[1]?.length ?? 0) > 3 ? "h5" : "h4";
    return (
      <div key={index} className="flex flex-col gap-2">
        {heading ? <Heading className="text-body font-semibold">{heading[2]}</Heading> : null}
        <DocumentParagraphs text={body} />
      </div>
    );
  });
}

/**
 * 문서 안의 표. 좁은 화면에서는 열이 화면 밖으로 잘리지 않도록 한 행을 세로로 풀고 칸마다 열 이름을 붙인다.
 * 모양을 바꾸면 브라우저가 표 구조를 잃을 수 있어 역할을 직접 적는다. 화면 낭독기는 열 제목을 표에서 읽으므로 칸의 이름표는 숨긴다.
 */
function DocumentTable({
  title,
  header,
  rows,
}: {
  title: string;
  header: readonly string[];
  rows: readonly (readonly string[])[];
}) {
  return (
    <TableScroll label={`${title} 표`}>
      <table role="table" className="w-full border-collapse text-left max-md:block">
        <caption className="sr-only">{title} 표</caption>
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row">
            {header.map((cell, column) => (
              <th
                key={column}
                role="columnheader"
                scope="col"
                className="min-w-28 border border-line bg-primary-soft px-3 py-2 font-semibold"
              >
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-md:flex max-md:flex-col max-md:gap-3">
          {rows.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              role="row"
              className="max-md:block max-md:rounded-control max-md:border max-md:border-line max-md:py-1"
            >
              {row.map((cell, column) => {
                const label = (
                  <span aria-hidden className="block font-semibold text-ink-2 md:hidden">
                    {header[column]}
                  </span>
                );
                const className =
                  "border border-line px-3 py-2 align-top max-md:block max-md:border-0 max-md:py-1";
                return column === 0 ? (
                  <th
                    key={column}
                    role="rowheader"
                    scope="row"
                    className={cn(className, "font-semibold")}
                  >
                    {label}
                    {cell}
                  </th>
                ) : (
                  <td key={column} role="cell" className={className}>
                    {label}
                    {cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/**
 * 문서 한 건. 상자 안에서 따로 스크롤하지 않고 화면과 함께 넘겨 좁은 화면이나 큰 글자에서도 갇히지 않게 한다.
 * 처음부터 펼쳐 두고, 다 읽은 사람은 접을 수 있다.
 */
function DocumentBody({ title, document }: { title: string; document: ShownDocument }) {
  // 채우지 못한 자리는 중괄호 대신 무엇이 빠졌는지 적는다. 이때 동의는 막혀 있다.
  const text = document.text.replace(
    /\{([^{}]*)\}/g,
    (_token, name: string) => `[${name || "내용"} 확인 필요]`,
  );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-body font-semibold text-ink">{title}</h3>
      <p className="text-caption text-ink-2">
        버전 {document.version}
        {document.effectiveDate ? ` · 시행 ${document.effectiveDate}` : ""}
      </p>
      <details open className="min-w-0 rounded-control border border-line px-4 py-3">
        <summary className="w-fit cursor-pointer rounded-sm text-caption font-semibold text-primary clickable-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {title} 접거나 펼치기
        </summary>
        <div
          role="region"
          aria-label={`${title} 본문`}
          className="mt-3 flex min-w-0 flex-col gap-3 text-caption leading-6 text-ink [overflow-wrap:anywhere]"
        >
          {splitDocumentTables(text).map((segment, index) =>
            segment.kind === "text" ? (
              <DocumentText key={index} text={segment.text} />
            ) : (
              <DocumentTable
                key={index}
                title={title}
                header={segment.header}
                rows={segment.rows}
              />
            ),
          )}
        </div>
      </details>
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
  const documents = status.current ? shownDocuments(status.current, businessName) : null;
  return (
    <Card title={COPY.documentsCard}>
      {documents ? (
        <div className="flex flex-col gap-6">
          <DocumentBody title={COPY.noticeDocument} document={documents.notice} />
          <DocumentBody title={COPY.providerListDocument} document={documents.providerList} />
        </div>
      ) : (
        <p className="text-caption text-ink-2">{COPY.documentsEmpty}</p>
      )}
    </Card>
  );
}
