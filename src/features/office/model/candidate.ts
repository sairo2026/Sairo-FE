import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { ENTITY_TYPE_LABEL, labelOf } from "./labels";

/**
 * 사무소 후보에 보이는 구분 정보. 같은 이름의 사무소를 가리도록 시·군·구, 등록관청, 마스킹한 개설등록번호만 보인다.
 * 이전 서버가 주는 전체 개설등록번호·주소와 대표 이름·연락처·사업자등록번호는 보이지 않는다.
 */
export function describeOfficeCandidate(office: OfficeSearchItem): string {
  const parts = [
    office.regionLabel ?? null,
    office.registrationAuthority && office.registrationAuthority !== office.regionLabel
      ? `등록관청 ${office.registrationAuthority}`
      : null,
    labelOf(ENTITY_TYPE_LABEL, office.entityType),
    office.licenseNumberMasked ? `개설등록번호 ${office.licenseNumberMasked}` : null,
  ];
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}
