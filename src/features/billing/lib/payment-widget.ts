export type BillingAuthRequest = {
  customerKey: string;
  successUrl: string;
  failUrl: string;
  /** 서버가 세션과 함께 내려 준 공개 키. 없거나 형식이 맞지 않으면 환경변수 키를 쓴다. */
  clientKey?: string | null;
};

/** 카드 등록창을 여는 포트. 실제 결제대행사 SDK와 테스트용 대역이 같은 형태를 따른다. */
export type BillingAuthLauncher = {
  /** 세션 응답의 공개 키를 알면 함께 넘긴다. 서버 키 또는 환경변수 키 중 하나라도 쓸 수 있으면 true. */
  isConfigured: (serverClientKey?: string | null) => boolean;
  requestBillingAuth: (request: BillingAuthRequest) => Promise<void>;
};

export class PaymentWidgetUnavailableError extends Error {
  constructor() {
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
  if (
    process.env.NEXT_PUBLIC_API_MOCKING === "enabled" &&
    process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
  ) {
    return "";
  }
  return (process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY ?? "").trim();
}

/** 서버가 준 키는 카드 등록용 공개 키(test_ck_·live_ck_)만 받는다. 위젯용·비밀 키나 임의 문자열은 버린다. */
const SERVER_CLIENT_KEY_PATTERN = /^(test|live)_ck_[A-Za-z0-9_-]{10,}$/;

function pickServerClientKey(serverKey: string | null | undefined): string {
  const key = (serverKey ?? "").trim();
  return SERVER_CLIENT_KEY_PATTERN.test(key) ? key : "";
}

/** 서버 공개 키가 유효하면 그것을, 아니면 환경변수 키를 쓴다. 둘 다 없으면 빈 문자열. */
function resolveClientKey(serverKey: string | null | undefined): string {
  return pickServerClientKey(serverKey) || readClientKey();
}

// 안내 문구의 시험/실제 판정은 세션 이전에 그려지므로 환경변수 키 기준을 유지한다(세션 직후 곧바로 등록창으로 넘어간다).
export function billingWidgetMode(): "test" | "live" | "unknown" {
  const key = readClientKey();
  if (key.startsWith("test_")) return "test";
  if (key.startsWith("live_")) return "live";
  return "unknown";
}

function loadSdk(): Promise<TossFactory> {
  if (typeof window === "undefined") return Promise.reject(new PaymentWidgetUnavailableError());
  if (window.TossPayments) return Promise.resolve(window.TossPayments);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.onload = () =>
      window.TossPayments
        ? resolve(window.TossPayments)
        : reject(new PaymentWidgetUnavailableError());
    script.onerror = () => reject(new PaymentWidgetUnavailableError());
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
