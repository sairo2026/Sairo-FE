const CLIENT_KEY_PATTERN = /^(test|live)_ck_[A-Za-z0-9_-]{10,}$/;

export function parseTossClientKey(value: string | null | undefined): string {
  const key = value?.trim() ?? "";
  return CLIENT_KEY_PATTERN.test(key) ? key : "";
}

export function allowedTossClientKey(key: string, liveAllowed: boolean): string {
  return key.startsWith("live_") && !liveAllowed ? "" : key;
}

export function readConfiguredTossClientKey(): string {
  return parseTossClientKey(process.env.NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY);
}

export function isLiveTossAllowed(): boolean {
  return process.env.NEXT_PUBLIC_SAIRO_TOSS_LIVE === "enabled";
}
