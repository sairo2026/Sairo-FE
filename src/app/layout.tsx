import type { Metadata } from "next";
import { headers } from "next/headers";
import { TextSizeBoot } from "@/shared/components/text-size-boot";
import { CSP_NONCE_HEADER } from "@/shared/lib/csp";
import { CspNonceProvider } from "@/shared/lib/csp-nonce";
import type { ReactNode } from "react";
// 글자 묶음별로 나뉜 서브셋이라 화면에 쓰인 글자의 묶음만 내려받는다. 글꼴 이름은 Pretendard Variable이다.
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";
import { Providers } from "./providers";
import {
  NOINDEX_ROBOTS,
  SITE_DESCRIPTION,
  SITE_OG_IMAGE,
  SITE_TITLE,
  SITE_URL,
} from "@/shared/lib/site-metadata";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: "%s | 사이로" },
  description: SITE_DESCRIPTION,
  applicationName: "사이로",
  robots: NOINDEX_ROBOTS,
  openGraph: {
    type: "website",
    siteName: "사이로(SAIRO)",
    locale: "ko_KR",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [SITE_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [SITE_OG_IMAGE.url],
  },
};

type RootLayoutProps = Readonly<{
  children: ReactNode;
}>;

export default async function RootLayout({ children }: RootLayoutProps) {
  // 요청마다 달라지는 nonce를 HTML에 넣어야 하므로 모든 화면을 요청 시점에 렌더링한다.
  const nonce = (await headers()).get(CSP_NONCE_HEADER) ?? undefined;
  return (
    <html lang="ko" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full flex flex-col">
        <CspNonceProvider nonce={nonce}>
          <TextSizeBoot />
          <Providers>{children}</Providers>
        </CspNonceProvider>
      </body>
    </html>
  );
}
