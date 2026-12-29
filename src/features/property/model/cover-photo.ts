type PhotoOrder = { photoId: number; sortOrder: number };

const byOrder = (a: PhotoOrder, b: PhotoOrder) =>
  a.sortOrder - b.sortOrder || a.photoId - b.photoId;

/** 대표 사진은 정렬 순서가 가장 앞인 사진이다. 순서가 같으면 먼저 올린 사진이 앞이다. */
export function coverPhotoIdOf(photos: readonly PhotoOrder[]): number | undefined {
  return [...photos].sort(byOrder)[0]?.photoId;
}

/**
 * 고른 사진을 대표로 만드는 데 필요한 순서 변경. 앞에 빈 번호가 없으면 지금 대표와 자리를 바꾼다.
 * 중간에 멈춰도 대표가 엉뚱한 사진으로 바뀌지 않도록 고른 사진을 먼저 옮긴다.
 */
export function planCoverPhoto(photos: readonly PhotoOrder[], photoId: number): PhotoOrder[] {
  const target = photos.find((photo) => photo.photoId === photoId);
  if (!target || coverPhotoIdOf(photos) === photoId) return [];
  const others = photos.filter((photo) => photo !== target);
  const first = Math.min(...others.map((photo) => photo.sortOrder));
  // 화면에서 고칠 수 있는 순서는 1부터이므로 그보다 앞 번호를 만들지 않는다.
  if (first > 1) return [{ photoId, sortOrder: first - 1 }];
  const vacated = Math.max(target.sortOrder, first + 1);
  return [
    ...(target.sortOrder === first ? [] : [{ photoId, sortOrder: first }]),
    ...others
      .filter((photo) => photo.sortOrder === first && photo.photoId < photoId)
      .map((photo) => ({ photoId: photo.photoId, sortOrder: vacated })),
  ];
}
