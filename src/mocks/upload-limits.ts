type MockUploadLimit = { enabled: boolean; maxBytes: number; extensions: string[] };

const EXTENSIONS = ["jpeg", "jpg", "pdf", "png"];
const closed = (): MockUploadLimit => ({
  enabled: false,
  maxBytes: 4_000_000,
  extensions: EXTENSIONS,
});

/** 나눠 올리기는 서버 기본값처럼 닫혀 있다. 큰 파일을 보는 시험만 연다. */
export const mockUploadLimits = { document: closed(), evidence: closed(), inquiry: closed() };

export function openMockUploadLimits() {
  const open = (maxBytes: number) => ({ enabled: true, maxBytes, extensions: EXTENSIONS });
  mockUploadLimits.document = open(20_971_520);
  mockUploadLimits.evidence = open(10_485_760);
  mockUploadLimits.inquiry = open(20_971_520);
}

export function resetMockUploadLimits() {
  mockUploadLimits.document = closed();
  mockUploadLimits.evidence = closed();
  mockUploadLimits.inquiry = closed();
}
