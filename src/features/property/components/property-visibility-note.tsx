/** 매물 등록·수정·상세에 같은 말로 알리는 공개 범위. 방문 링크로 전달되는 정보까지 함께 밝힌다. */
export function PropertyVisibilityNote() {
  return (
    <p className="text-caption text-ink-2">
      등록한 매물은 사무소 안에서 쓰며 외부에 공개되지 않습니다. 방문 링크를 받은 사람에게는 매물
      이름과 위치처럼 방문에 필요한 정보만 보입니다.
    </p>
  );
}
