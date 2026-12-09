import {
  allowedTossClientKey,
  isLiveTossAllowed,
  parseTossClientKey,
  readConfiguredTossClientKey,
} from "@/shared/lib/toss-client-key";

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

/** 서버에 공개 키가 있으면 우선한다. 유효한 LIVE 키가 Preview에 오면 다른 키로 같은 세션을 열지 않는다. */
function resolveClientKey(serverKey: string | null | undefined): string {
  if (process.env.NEXT_PUBLIC_API_MOCKING === "enabled") return "";
  const key = parseTossClientKey(serverKey) || readConfiguredTossClientKey();
  return allowedTossClientKey(key, isLiveTossAllowed());
}

// 안내 문구의 시험/실제 판정은 세션 이전에 그려지므로 환경변수 키 기준을 유지한다(세션 직후 곧바로 등록창으로 넘어간다).
export function billingWidgetMode(): "test" | "live" | "unknown" {
  const key = resolveClientKey(null);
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
