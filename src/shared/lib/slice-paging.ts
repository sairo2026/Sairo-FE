import { ApiError } from "@/shared/api/api-error";
import type { PaginationProps } from "@/shared/components/ui/pagination";
import { OFFSET_DEPTH_LIMIT } from "./slice-navigation";
import type { SliceNavSnapshot, SlicePlace } from "./slice-navigation";

/** cursor를 보낸 요청이 cursor 오류(400, 첫 오류 필드가 cursor)로 거절됐는지. edge 오류나 다른 400은 일반 오류다. */
export function isCursorRejected(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.code === "INVALID_REQUEST" &&
    error.fieldErrors?.[0]?.field === "cursor"
  );
}

/** DataTable에 넘길 현재 쪽 번호. 끝으로 이동한 뒤에는 번호를 알 수 없어 1로 두고 "끝"으로 표시한다. */
export function sliceNumber(nav: SliceNavSnapshot): number {
  return nav.label.kind === "number" ? nav.label.n : 1;
}

/** 끝으로 이동한 뒤에는 총 건수(센 시각 값)와 현재 위치를 짝지을 수 없어 총 건수를 보여주지 않는다. */
export function sliceTotalCount(nav: SliceNavSnapshot, total: number | undefined) {
  return nav.label.kind === "end" ? undefined : total;
}

type SliceActions = { first: () => void; last: () => void };

/**
 * DataTable의 이동 단추 설정. 이전 쪽이 있는지는 쪽 번호가 아니라 응답(hasPrevious)으로 판단한다.
 * 쪽 번호로 갈 수 없는 깊은 번호는 감추고, 그런 위치는 "끝으로"로 갈 수 있게 한다.
 */
export function slicePaging(
  slice: SliceActions & { nav: SliceNavSnapshot },
  data: { hasPrevious?: boolean } | undefined,
  total: number | undefined,
  size: number,
): Pick<PaginationProps, "hasPrevious" | "currentLabel" | "onFirst" | "onLast" | "reachable"> {
  const { nav } = slice;
  const atEnd = nav.label.kind === "end";
  const lastPageReachable =
    total !== undefined && !atEnd && (Math.ceil(total / size) - 1) * size < OFFSET_DEPTH_LIMIT;
  const hasPrevious = data?.hasPrevious ?? (sliceNumber(nav) > 1 && !atEnd);
  // 끝·cursor 위치에서 요청이 실패해 응답이 없어도 처음 쪽으로 돌아갈 수 있어야 한다.
  // 총 건수를 몰라 1번 쪽 단추가 없는 쪽 번호 위치(2쪽 이후)에서도 처음으로 돌아갈 수 있어야 한다.
  const canGoFirst =
    nav.position.kind === "last" ||
    nav.position.kind === "cursor" ||
    (nav.position.kind === "page" && nav.position.page > 0 && total === undefined);
  return {
    hasPrevious,
    currentLabel: nav.label.kind === "end" ? endLabel(nav.label.back) : undefined,
    onFirst: canGoFirst ? slice.first : undefined,
    // 구 서버는 edge를 무시하고 첫 쪽을 돌려주므로, 가장 최근 응답에 cursor 계약 필드가 있을 때만 보인다.
    onLast: nav.supportsCursor && !lastPageReachable ? slice.last : undefined,
    reachable: (page) => (page - 1) * size < OFFSET_DEPTH_LIMIT,
  };
}

function endLabel(back: number) {
  return back > 0 ? `끝에서 ${back}쪽 앞` : "끝";
}

type SliceMover = {
  nav: SliceNavSnapshot;
  next: (cursor?: string | null) => void;
  previous: (cursor?: string | null) => void;
  goToPage: (n: number) => boolean;
};

/** 쪽 번호 단추를 눌렀을 때의 이동. 바로 앞·뒤 쪽은 응답이 준 cursor를, 그 밖은 쪽 번호(offset)를 쓴다. */
export function sliceChangePage(
  slice: SliceMover,
  data: { nextCursor?: string | null; prevCursor?: string | null } | undefined,
  target: number,
) {
  const current = sliceNumber(slice.nav);
  if (slice.nav.label.kind === "end") {
    // 끝 표시 쪽은 번호가 없어 앞뒤 단추(번호 ±1)만 이동한다. 현재 쪽을 다시 누르면 아무 일도 하지 않는다.
    if (target > current) slice.next(data?.nextCursor);
    else if (target < current) slice.previous(data?.prevCursor);
    return;
  }
  if (target === current + 1) slice.next(data?.nextCursor);
  else if (target === current - 1) slice.previous(data?.prevCursor);
  else slice.goToPage(target);
}

/** 응답에 cursor 계약 필드(nextCursor·prevCursor·hasPrevious)가 하나라도 담겨 있는지. 구 서버 응답은 아니다. */
export function hasCursorContract(data: {
  nextCursor?: string | null;
  prevCursor?: string | null;
  hasPrevious?: boolean;
}): boolean {
  return (
    data.nextCursor !== undefined || data.prevCursor !== undefined || data.hasPrevious !== undefined
  );
}

/** 쪽 번호가 대략의 값인 위치인지. cursor로 이동해 번호가 있는 쪽만 해당하고, 끝 표시 쪽에는 번호가 없다. */
export function sliceApproximate(nav: SliceNavSnapshot): boolean {
  return nav.position.kind === "cursor" && nav.label.kind === "number";
}

/**
 * 뒤로 가기에서 되살릴 위치. 쪽 번호는 주소에 남겨도 되지만, 서버가 준 cursor에는 정렬에 쓴 이름이 들어 있을 수 있어
 * place는 주소가 아니라 탭 메모리에만 둔다.
 */
export function sliceReturnValues(nav: SliceNavSnapshot): { page: number; place: string } {
  const { position, label } = nav;
  return position.kind === "page"
    ? { page: position.page + 1, place: "" }
    : { page: 1, place: JSON.stringify({ position, label }) };
}

/** sliceReturnValues로 남긴 위치를 되살린다. 쪽 번호로 갈 수 없는 깊은 번호는 처음 쪽으로 연다. */
export function restoreSlicePlace(
  values: { page: number; place: string },
  size: number,
): SlicePlace | undefined {
  if (values.place) return JSON.parse(values.place) as SlicePlace;
  const { page } = values;
  if (page <= 1 || (page - 1) * size >= OFFSET_DEPTH_LIMIT) return undefined;
  return { position: { kind: "page", page: page - 1 }, label: { kind: "number", n: page } };
}
