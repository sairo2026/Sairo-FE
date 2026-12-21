export const CLIENT_BUILD_HEADER = "X-Sairo-Client-Build";

const BUILD_ID_PATTERN = /^[0-9a-f]{8}$/;

/** 서버가 구 번들과 신 번들을 구분해 세도록 빌드 해시 앞 8자를 보낸다. 형식이 다르면 개발 빌드(dev)로 본다. */
export function readClientBuild(raw: string | undefined): string {
  return raw !== undefined && BUILD_ID_PATTERN.test(raw) ? raw : "dev";
}

export const CLIENT_BUILD = readClientBuild(process.env.NEXT_PUBLIC_SAIRO_CLIENT_BUILD);
