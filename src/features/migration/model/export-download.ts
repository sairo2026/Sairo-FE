import type { ExportResultResponse } from "@/lib/api/contracts/migration.schema";

// 주소와 파일의 유효 기간은 서로 다르다. 파일 본문은 JS 메모리에 복제하지 않는다.
export function startExportDownload(result: ExportResultResponse, exportId: number): boolean {
  const now = Date.now();
  if (
    result.exportId !== exportId ||
    result.status !== "COMPLETED" ||
    !result.downloadUrl ||
    !result.fileExpiresAt ||
    !result.expiresAt ||
    !(Date.parse(result.fileExpiresAt) > now) ||
    !(Date.parse(result.expiresAt) > now)
  )
    return false;
  let url: URL;
  try {
    url = new URL(result.downloadUrl);
  } catch {
    return false;
  }
  const local = (host: string) => ["127.0.0.1", "localhost", "[::1]"].includes(host);
  const isolated =
    location.protocol === "http:" &&
    local(location.hostname) &&
    local(url.hostname) &&
    url.protocol === "http:";
  if ((url.protocol !== "https:" && !isolated) || url.username || url.password || url.hash)
    return false;
  const link = document.createElement("a");
  link.href = url.href;
  link.rel = "noreferrer";
  link.referrerPolicy = "no-referrer";
  link.click();
  return true;
}
