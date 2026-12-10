export type BillingAuthRequest = {
  customerKey: string;
  successUrl: string;
  failUrl: string;
  /** 서버가 세션과 함께 내려 준 카드 등록용 공개 키. */
  clientKey?: string | null;
};

/** 카드 등록창을 여는 포트. 실제 결제대행사 SDK와 테스트용 대역이 같은 형태를 따른다. */
export type BillingAuthLauncher = {
  /** 세션 응답의 공개 키를 알면 함께 넘긴다. live 환경에서는 유효한 서버 live 키가 필요하다. */
  isConfigured: (serverClientKey?: string | null) => boolean;
  requestBillingAuth: (request: BillingAuthRequest) => Promise<void>;
};

export class PaymentWidgetUnavailableError extends Error {
  constructor(readonly reason: "configuration" | "sdk" = "configuration") {
    super("카드 등록창을 열 수 없습니다.");
    this.name = "PaymentWidgetUnavailableError";
  }
}

const SDK_URL = "https://js.tosspayments.com/v2/standard";

type TossPaymentHandle = {
  requestBillingAuth: (options: {
    method: "CARD";
    successUrl: string;
    failUrl: string;
  }) => Promise<void>;
};
type TossFactory = (clientKey: string) => {
  payment: (options: { customerKey: string }) => TossPaymentHandle;
};

declare global {
  interface Window {
    TossPayments?: TossFactory;
  }
}

function readClientKey(): string {
  return (process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY ?? "").trim();
}

/** 서버가 준 키는 카드 등록용 공개 키(test_ck_·live_ck_)만 받는다. 위젯용·비밀 키나 임의 문자열은 버린다. */
const SERVER_CLIENT_KEY_PATTERN = /^(test|live)_ck_[A-Za-z0-9_-]{10,}$/;

function pickServerClientKey(serverKey: string | null | undefined): string {
  const key = (serverKey ?? "").trim();
  return SERVER_CLIENT_KEY_PATTERN.test(key) ? key : "";
}

/** live 빌드에서는 서버가 해당 세션에 준 live 키만 쓴다. 격리 test 빌드는 test 키만 허용한다. */
function resolveClientKey(serverKey: string | null | undefined): string {
  const buildKey = readClientKey();
  const sessionKey = pickServerClientKey(serverKey);
  if (buildKey.startsWith("live_")) return sessionKey.startsWith("live_ck_") ? sessionKey : "";
  if (buildKey.startsWith("test_")) {
    if (sessionKey.startsWith("test_ck_")) return sessionKey;
    return SERVER_CLIENT_KEY_PATTERN.test(buildKey) && buildKey.startsWith("test_ck_")
      ? buildKey
      : "";
  }
  return sessionKey;
}

// 안내 문구의 시험/실제 판정은 세션 이전에 그려지므로 환경변수 키 기준을 유지한다(세션 직후 곧바로 등록창으로 넘어간다).
export function billingWidgetMode(): "test" | "live" | "unknown" {
  const key = readClientKey();
  if (key.startsWith("test_")) return "test";
  if (key.startsWith("live_")) return "live";
  return "unknown";
}

function loadSdk(): Promise<TossFactory> {
  if (typeof window === "undefined")
    return Promise.reject(new PaymentWidgetUnavailableError("sdk"));
  if (window.TossPayments) return Promise.resolve(window.TossPayments);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.onload = () =>
      window.TossPayments
        ? resolve(window.TossPayments)
        : reject(new PaymentWidgetUnavailableError("sdk"));
    script.onerror = () => {
      script.remove();
      reject(new PaymentWidgetUnavailableError("sdk"));
    };
    document.head.appendChild(script);
  });
}

/** 카드 등록용 공개 설정이 없으면 등록창을 열지 않는다. */
export const tossBillingAuthLauncher: BillingAuthLauncher = {
  isConfigured: (serverClientKey) => resolveClientKey(serverClientKey) !== "",
  async requestBillingAuth({ customerKey, successUrl, failUrl, clientKey: serverClientKey }) {
    const clientKey = resolveClientKey(serverClientKey);
    if (clientKey === "") throw new PaymentWidgetUnavailableError();
    const factory = await loadSdk();
    await factory(clientKey).payment({ customerKey }).requestBillingAuth({
      method: "CARD",
      successUrl,
      failUrl,
    });
  },
};
