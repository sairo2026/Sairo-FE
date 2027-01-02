"use client";

import { simpleCustomerHeaders } from "../model/standard-mapping";
import workbook from "../model/workbook.json";
import { Card } from "@/shared/components/ui/card";
import { targetTypeLabel } from "../model/labels";
import {
  IMPORT_GUIDE_COLUMNS,
  sampleCsvHref,
  sampleFileName,
  type GuideTarget,
} from "../model/import-guide";
import { fileTips, guideWarnings } from "../model/contract-import";
import { IMPORT_COPY } from "../model/messages";

const SUMMARY =
  "w-fit cursor-pointer rounded-sm text-caption font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function isGuideTarget(value: string): value is GuideTarget {
  return value === "CUSTOMER" || value === "PROPERTY" || value === "CONTRACT";
}

/** 가져오기 순서와 올릴 파일의 열 구성, 샘플 파일을 미리 알려 준다. 꼭 알아야 할 주의사항만 펼쳐 둔다. */
export function ImportGuide({
  targetType,
  contracts = false,
}: {
  targetType: string;
  /** 서버가 계약 가져오기를 지원하는지. */
  contracts?: boolean;
}) {
  const target = isGuideTarget(targetType) ? targetType : null;
  return (
    <Card title="가져오기 순서와 파일 준비">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2 rounded-control border border-line p-4 text-caption text-ink">
          <a
            href="/import-simple.xlsx"
            download="SAIRO_고객_매물_간편.xlsx"
            className="w-fit rounded-sm font-semibold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            고객·매물 간편 양식 내려받기 (Excel)
          </a>
          <p>
            간편 양식은 고객 6열과 매물 16열입니다. 법인 고객을 구분할 때만 아래 양식을 사용하세요.
          </p>
          <a
            href="/import-template.xlsx"
            download="SAIRO_고객_매물_입력양식.xlsx"
            className="w-fit rounded-sm font-semibold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            고객·매물 빈 양식 내려받기 (법인여부 포함, Excel)
          </a>
          <p>
            필요한 시트만 2행부터 작성하세요. 고객은 고객명, 매물은 매물명이 필수입니다. 두 종류를
            모두 가져오려면 종류별로 파일을 올리고 해당 시트를 선택하세요.
          </p>
          <details>
            <summary className={SUMMARY}>표준 양식 작성 방법</summary>
            <div className="mt-2 grid gap-2">
              <p>
                첫 행의 열 이름은 그대로 두세요. 번호와 연락처는 앞의 0이 지워지지 않도록 텍스트로
                입력하세요. 같은 출처의 자료는 원본 시스템 이름과 번호를 유지하세요. 번호가 없으면
                다시 가져올 때 중복될 수 있습니다.
              </p>
              <p>
                면적은 ㎡, 관리비는 원 단위입니다. 입주협의가 예이면 입주가능일을 비우세요. 매물의
                활성 등록과 방문 후보 노출에는 별도 조건이 있습니다.
              </p>
              <p>
                <strong>간편 고객 6열</strong> · {simpleCustomerHeaders.join(", ")}
              </p>
              <p>
                법인여부는 사무소가 아닌 고객의 구분입니다. 법인이면 예, 개인이면 아니오로
                입력하세요. 선택 항목이므로 비워 둘 수 있습니다.
              </p>
              {Object.entries(workbook).map(([sheet, names]) => (
                <p key={sheet}>
                  <strong>
                    {sheet} {names.length}열
                  </strong>{" "}
                  · {names.join(", ")}
                </p>
              ))}
              <p>
                보증금, 월세, 소유주·임차인 관계, 첨부, 상태와 담당자는 이 양식으로 복원되지
                않습니다.
              </p>
            </div>
          </details>
        </div>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-caption text-ink">
          {guideWarnings(contracts).map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
        <details>
          <summary className={SUMMARY}>가져오기 순서</summary>
          <ol className="mt-3 grid gap-2 text-caption text-ink sm:grid-cols-5">
            {IMPORT_COPY.steps.map((step, index) => (
              <li key={step} className="rounded-control border border-line bg-surface px-3 py-2">
                <span className="font-semibold text-primary">{index + 1}. </span>
                {step}
              </li>
            ))}
          </ol>
        </details>
        <details>
          <summary className={SUMMARY}>파일 제한과 실패한 줄 다시 올리기</summary>
          <ul className="mt-3 flex list-disc flex-col gap-1 pl-5 text-caption text-ink-2">
            {fileTips(contracts).map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </details>
        {target ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-caption font-semibold text-ink">
                {targetTypeLabel(target)} 파일 예시
              </p>
              <a
                href={sampleCsvHref(target)}
                download={sampleFileName(target)}
                className="text-caption font-semibold text-primary hover:underline"
              >
                샘플 파일 내려받기 (CSV)
              </a>
            </div>
            <details>
              <summary className={SUMMARY}>열 구성 자세히 보기</summary>
              <div className="mt-3 overflow-x-auto rounded-control border border-line">
                <table className="w-full min-w-[36rem] border-collapse text-left text-caption">
                  <caption className="sr-only">올릴 파일의 열 구성</caption>
                  <thead className="bg-surface">
                    <tr>
                      {["열 이름", "필수", "설명", "예시"].map((column) => (
                        <th key={column} scope="col" className="px-3 py-2 font-semibold text-ink">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {IMPORT_GUIDE_COLUMNS[target].map((column) => (
                      <tr key={column.header} className="border-t border-line align-top">
                        <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">
                          {column.header}
                        </th>
                        <td className="px-3 py-2 text-ink-2">
                          {column.required ? "필수" : "선택"}
                        </td>
                        <td className="px-3 py-2 text-ink-2">{column.description}</td>
                        <td className="px-3 py-2 text-ink-2">{column.example}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-caption text-ink-2">{IMPORT_COPY.guideColumnNote}</p>
            </details>
          </div>
        ) : (
          <p className="text-caption text-ink-2">{IMPORT_COPY.guidePickTarget}</p>
        )}
      </div>
    </Card>
  );
}
