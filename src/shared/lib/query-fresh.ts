type FlagQuery = { isSuccess: boolean; isFetching: boolean; isPlaceholderData: boolean };

/**
 * 지금 조건으로 막 받은 성공 응답인지. 캐시에 남은 이전 응답, 다시 받는 중인 응답,
 * 이전 조건의 자리 채움 응답은 화면에 쓰지 않고 불러오는 중으로 둔다.
 */
export function isFreshQuery<T extends FlagQuery>(
  query: T,
): query is Extract<T, { isSuccess: true }> {
  return query.isSuccess && !query.isFetching && !query.isPlaceholderData;
}
