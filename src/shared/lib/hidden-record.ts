/** 서버가 볼 수 없는 고객·매물의 이름 대신 보내는 표시. 실제 이름이 아니므로 다시 저장하지 않는다. */
export const HIDDEN_CUSTOMER_NAME = "권한 없는 고객";
export const HIDDEN_PROPERTY_NAME = "권한 없는 매물";

export function isHiddenRecordName(name: string | null | undefined): boolean {
  return name === HIDDEN_CUSTOMER_NAME || name === HIDDEN_PROPERTY_NAME;
}

type LinkIds = { relatedCustomerId: number | null; relatedPropertyId: number | null };
type LinkNames = { relatedCustomerName?: string | null; relatedPropertyName?: string | null };

/** 가려진 연결은 수정 요청에서 필드째 뺀다. 필드가 없으면 서버가 원래 연결을 그대로 둔다. */
export function withoutHiddenLinks<T extends LinkIds>(
  request: T,
  names: LinkNames,
): Omit<T, keyof LinkIds> & Partial<LinkIds> {
  const { relatedCustomerId, relatedPropertyId, ...rest } = request;
  return {
    ...rest,
    ...(isHiddenRecordName(names.relatedCustomerName) ? {} : { relatedCustomerId }),
    ...(isHiddenRecordName(names.relatedPropertyName) ? {} : { relatedPropertyId }),
  };
}
