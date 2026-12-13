"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  ContractFeeAssetKindSchema,
  type ContractFeeAssetKind,
} from "@/lib/api/contracts/contract.schema";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { formatKrw } from "@/shared/lib/format";
import { fetchFeeCap } from "../api/contract-extra.api";
import { describeContractError } from "../model/messages";

const ASSET_OPTIONS = [
  { value: "HOUSING", label: "주택" },
  { value: "QUALIFIED_OFFICETEL", label: "요건을 충족한 오피스텔" },
  { value: "OTHER", label: "그 외 중개대상물" },
];
const JURISDICTIONS: Partial<Record<string, string>> = {
  SEOUL: "서울특별시",
  BUSAN: "부산광역시",
  DAEGU: "대구광역시",
  INCHEON: "인천광역시",
  GWANGJU: "광주광역시",
  DAEJEON: "대전광역시",
  ULSAN: "울산광역시",
  SEJONG: "세종특별자치시",
  GYEONGGI: "경기도",
  GANGWON: "강원특별자치도",
  CHUNGBUK: "충청북도",
  CHUNGNAM: "충청남도",
  JEONBUK: "전북특별자치도",
  JEONNAM: "전라남도",
  JEONNAM_GWANGJU: "전남광주통합특별시",
  GYEONGBUK: "경상북도",
  GYEONGNAM: "경상남도",
  JEJU: "제주특별자치도",
  NATIONAL: "전국",
};

function FeeCapResult({
  contractId,
  assetKind,
}: {
  contractId: number;
  assetKind: ContractFeeAssetKind;
}) {
  const query = useQuery({
    queryKey: ["contract", "fee-cap", contractId, assetKind],
    queryFn: ({ signal }) => fetchFeeCap(contractId, assetKind, signal),
    gcTime: 0,
  });
  if (query.isPending) return <p role="status">법정 상한을 불러오는 중입니다.</p>;
  if (query.isError) {
    const error = query.error;
    const fields = fieldErrorMap(error);
    const invalidInput =
      fields.officeAddress ??
      fields.signedDate ??
      fields.salePrice ??
      fields.depositAmount ??
      fields.monthlyRentAmount;
    const permissionError =
      error instanceof ApiError && (error.status === 401 || error.status === 403);
    return (
      <div className="flex flex-col items-start gap-2">
        <FormAlert>
          {invalidInput ??
            describeContractError(error, "이 계약의 법정 상한을 확인하지 못했습니다.")}
        </FormAlert>
        {!invalidInput && !permissionError ? (
          <Button
            variant="outlined"
            isLoading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            다시 조회
          </Button>
        ) : null}
      </div>
    );
  }
  const result = query.data;
  return (
    <div aria-live="polite" className="flex flex-col gap-3">
      <DetailList
        items={[
          {
            label: "한쪽의 법정 상한(부가세 제외)",
            value: formatKrw(result.statutoryCapExcludingVatWon),
          },
          { label: "기준 거래금액", value: formatKrw(result.transactionValueWon) },
          { label: "상한 요율", value: `${result.maximumRatePermille / 10}%` },
          ...(result.fixedCapWon === null
            ? []
            : [{ label: "금액 한도", value: formatKrw(result.fixedCapWon) }]),
          {
            label: "적용 지역",
            value: JURISDICTIONS[result.jurisdiction] ?? "적용 근거에서 확인해 주세요.",
          },
          { label: "계산 기준일", value: result.calculationDate },
          { label: "기준 시행일", value: result.effectiveSince },
        ]}
      />
      <a
        href={result.sourceUrl}
        target="_blank"
        rel="noreferrer"
        className="w-fit font-semibold text-primary underline clickable-link"
      >
        적용 근거 보기
      </a>
    </div>
  );
}

export function FeeCapDialog({ contractId, onClose }: { contractId: number; onClose: () => void }) {
  const [assetKind, setAssetKind] = useState<ContractFeeAssetKind>();
  return (
    <Modal
      isOpen
      title="중개보수 법정 상한"
      onClose={onClose}
      footer={<Button onClick={onClose}>닫기</Button>}
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label="중개대상물 유형"
          options={ASSET_OPTIONS}
          placeholder="확인한 유형을 선택하세요"
          value={assetKind ?? ""}
          onValueChange={(value) => setAssetKind(ContractFeeAssetKindSchema.safeParse(value).data)}
        />
        <FormNotice>
          오피스텔은 전용면적 85㎡ 이하이며 상하수도를 갖춘 전용 입식 부엌, 전용 수세식 화장실과
          목욕시설이 있는 경우에 해당 유형을 선택하세요.
        </FormNotice>
        {assetKind ? <FeeCapResult contractId={contractId} assetKind={assetKind} /> : null}
      </div>
    </Modal>
  );
}
