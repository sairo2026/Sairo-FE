/** 쪽 번호(offset)로 이동해도 되는 가장 깊은 위치. 이보다 깊은 이동은 서버가 준 cursor로만 한다. */
export const OFFSET_DEPTH_LIMIT = 10_000;

export const SLICE_RESET_NOTICE = "목록이 바뀌어 처음 쪽으로 돌아갑니다.";

/** 서버에 요청할 위치. cursor는 서버가 준 값을 해석 없이 그대로 보낸다. */
export type SlicePosition =
  { kind: "page"; page: number } | { kind: "cursor"; cursor: string } | { kind: "last" };

/** 화면에 보이는 현재 위치. 끝으로 이동한 뒤에는 총 건수가 바뀔 수 있어 쪽 번호 대신 끝에서의 거리로 표시한다. */
export type SliceLabel = { kind: "number"; n: number } | { kind: "end"; back: number };

export type SliceNavSnapshot = {
  key: string;
  size: number;
  position: SlicePosition;
  label: SliceLabel;
  /** 처음 쪽으로 돌아가면서 사용자에게 알릴 안내 */
  notice?: string;
  /** 이동할 때마다 늘어난다. 응답 관찰을 이동과 짝지을 때 쓴다. */
  version: number;
  /** 가장 최근 응답에 cursor 계약 필드(nextCursor·prevCursor·hasPrevious)가 있었는지. 없으면 끝으로 이동을 보이지 않는다. */
  supportsCursor: boolean;
};

export type SliceObservation = {
  version: number;
  itemCount: number;
  hasPrevious?: boolean;
  /** 응답에 cursor 계약 필드가 있었는지 */
  contract?: boolean;
  /** cursor 오류(400, fieldErrors의 cursor)로 요청이 거절됨 */
  cursorRejected?: boolean;
};

export function initialSliceNav(
  key: string,
  size: number,
  version = 0,
  supportsCursor = false,
): SliceNavSnapshot {
  return {
    key,
    size,
    position: { kind: "page", page: 0 },
    label: { kind: "number", n: 1 },
    version,
    supportsCursor,
  };
}

/**
 * 고객·매물 목록의 쪽 이동. 얕은 쪽은 쪽 번호(offset)로, 1만 건보다 깊은 이동은 서버가 준 cursor로 한다.
 * 조건(정렬·필터·검색어·보관·쪽 크기)이 바뀌면 cursor를 모두 버리고 처음 쪽으로 돌아간다.
 */
export class SliceNavigationController {
  private snapshot: SliceNavSnapshot;
  private handledVersion = -1;
  private readonly listeners = new Set<() => void>();

  constructor(key: string, size: number) {
    this.snapshot = initialSliceNav(key, size);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SliceNavSnapshot => this.snapshot;

  /** 조건이 바뀌었으면 cursor를 버리고 처음 쪽으로 돌아간다(안내 없음: 사용자가 직접 바꾼 것이다). */
  configure(key: string, size: number) {
    if (key === this.snapshot.key && size === this.snapshot.size) return;
    this.set(initialSliceNav(key, size, this.snapshot.version + 1, this.snapshot.supportsCursor));
  }

  first() {
    this.set(this.reset());
  }

  /** 쪽 번호로 이동한다. 너무 깊어 쪽 번호로는 갈 수 없으면 false. */
  goToPage(n: number): boolean {
    const { size } = this.snapshot;
    if (!Number.isInteger(n) || n < 1 || (n - 1) * size >= OFFSET_DEPTH_LIMIT) return false;
    this.move({ kind: "page", page: n - 1 }, { kind: "number", n });
    return true;
  }

  next(nextCursor?: string | null) {
    const { position, label, size } = this.snapshot;
    if (position.kind === "page" && (position.page + 1) * size < OFFSET_DEPTH_LIMIT) {
      this.move(
        { kind: "page", page: position.page + 1 },
        { kind: "number", n: position.page + 2 },
      );
      return;
    }
    if (!nextCursor) return;
    if (label.kind === "number") {
      this.move({ kind: "cursor", cursor: nextCursor }, { kind: "number", n: label.n + 1 });
    } else {
      this.move(
        { kind: "cursor", cursor: nextCursor },
        { kind: "end", back: Math.max(0, label.back - 1) },
      );
    }
  }

  previous(prevCursor?: string | null) {
    const { label, size } = this.snapshot;
    if (label.kind === "number") {
      if (label.n <= 1) return;
      const target = label.n - 1;
      if ((target - 1) * size < OFFSET_DEPTH_LIMIT) {
        this.move({ kind: "page", page: target - 1 }, { kind: "number", n: target });
      } else if (prevCursor) {
        this.move({ kind: "cursor", cursor: prevCursor }, { kind: "number", n: target });
      }
      return;
    }
    if (prevCursor) {
      this.move({ kind: "cursor", cursor: prevCursor }, { kind: "end", back: label.back + 1 });
    }
  }

  last() {
    this.move({ kind: "last" }, { kind: "end", back: 0 });
  }

  /**
   * 응답을 확인한다. 이동 중 행이 삭제되어 빈 쪽이 오거나 cursor가 거절되면 처음 쪽으로 돌아가고 안내를 남긴다.
   * 같은 이동에 대한 응답은 한 번만 처리하며, 처음 쪽이 비어 있는 경우는 일반 빈 목록이라 돌아가지 않는다.
   */
  observe(observation: SliceObservation) {
    // 계약 필드가 담긴 응답이면 올리고, 하나도 없는 응답이면 내린다(서버를 되돌린 뒤 열려 있던 화면 방어).
    if (
      observation.contract !== undefined &&
      observation.contract !== this.snapshot.supportsCursor
    ) {
      this.set({ ...this.snapshot, supportsCursor: observation.contract });
    }
    if (observation.version !== this.snapshot.version) return;
    const { position } = this.snapshot;
    // 구 서버로 되돌아가 edge·cursor가 무시되면 첫 쪽이 끝·cursor 위치처럼 보이므로 처음으로 돌아간다.
    // 같은 위치를 다시 조회한 응답(창 포커스 복귀·무효화)에도 적용해야 해서 한 번만 처리하는 확인보다 앞에 둔다.
    if (
      observation.contract === false &&
      (position.kind === "last" || position.kind === "cursor")
    ) {
      this.handledVersion = observation.version;
      this.set({ ...this.reset(), notice: SLICE_RESET_NOTICE });
      return;
    }
    if (this.handledVersion === observation.version) return;
    this.handledVersion = observation.version;
    const movedAway =
      position.kind === "cursor" ||
      (position.kind === "page" && position.page > 0) ||
      (position.kind === "last" && observation.hasPrevious === true);
    const emptyAfterMove = observation.itemCount === 0 && movedAway;
    const rejected = observation.cursorRejected === true && position.kind === "cursor";
    if (emptyAfterMove || rejected) {
      this.set({ ...this.reset(), notice: SLICE_RESET_NOTICE });
    }
  }

  dismissNotice() {
    if (this.snapshot.notice === undefined) return;
    this.set({ ...this.snapshot, notice: undefined });
  }

  private reset(): SliceNavSnapshot {
    const { key, size, version, supportsCursor } = this.snapshot;
    return initialSliceNav(key, size, version + 1, supportsCursor);
  }

  private move(position: SlicePosition, label: SliceLabel) {
    this.set({
      ...this.snapshot,
      position,
      label,
      notice: undefined,
      version: this.snapshot.version + 1,
    });
  }

  private set(snapshot: SliceNavSnapshot) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}
