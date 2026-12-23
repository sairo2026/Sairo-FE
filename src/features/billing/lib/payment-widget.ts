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
  /** 서버가 카드 등록 세션과 함께 내려 준 공개 키. LIVE에서는 필수다. */
  clientKey?: string | null;
};

/** 카드 등록창을 여는 포트. 실제 결제대행사 SDK와 테스트용 대역이 같은 형태를 따른다. */
export type BillingAuthLauncher = {
  /** 등록 세션 공개 키가 실행 환경에서 사용 가능하면 true. */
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

function resolveClientKey(serverKey: string | null | undefined): string {
  if (process.env.NEXT_PUBLIC_API_MOCKING === "enabled") return "";
  const sessionKey = parseTossClientKey(serverKey);
  if (isLiveTossAllowed()) return sessionKey.startsWith("live_ck_") ? sessionKey : "";
  return allowedTossClientKey(sessionKey || readConfiguredTossClientKey(), false);
}

// 세션 전 표시하는 운영·시험 안내는 배포 환경을 기준으로 한다.
export function billingWidgetMode(): "test" | "live" | "unknown" {
  if (process.env.NEXT_PUBLIC_API_MOCKING === "enabled") return "unknown";
  if (isLiveTossAllowed()) return "live";
  if (readConfiguredTossClientKey().startsWith("test_ck_")) return "test";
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
