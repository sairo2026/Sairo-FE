import { headers } from "next/headers";
import { isNativeAppAgent } from "@/shared/lib/native-app-agent";
import { loadPublicCompanyInfo, loadPublicLaunchOffer } from "@/shared/lib/server-public-data";
import { PublicPricingScreen } from "./public-pricing-screen";

export async function PublicPricingScreenServer() {
  // 본문의 문의 안내와 푸터가 같은 회사 정보 쿼리를 쓰므로 같은 서버 값을 둘 다에 준다(같은 요청 안에서 한 번만 가져온다).
  const [companyInfo, offer] = await Promise.all([
    loadPublicCompanyInfo(),
    loadPublicLaunchOffer(),
  ]);
  // 앱이 연 첫 화면에 요금표와 가입 단추가 잠깐이라도 보이지 않도록 서버가 그릴 때부터 구분한다.
  const openedInApp = isNativeAppAgent((await headers()).get("user-agent"));
  return (
    <PublicPricingScreen
      initialCompanyInfo={companyInfo}
      initialOffer={openedInApp ? undefined : offer}
      openedInApp={openedInApp}
    />
  );
}
