import {
  loadPublicCompanyInfo,
  loadPublicLaunchOffer,
  loadPublicPricing,
} from "@/shared/lib/server-public-data";
import { PublicPricingScreen } from "./public-pricing-screen";

export async function PublicPricingScreenServer() {
  // 본문의 문의 안내와 푸터가 같은 회사 정보 쿼리를 쓰므로 같은 서버 값을 둘 다에 준다(같은 요청 안에서 한 번만 가져온다).
  const [pricing, companyInfo, offer] = await Promise.all([
    loadPublicPricing(),
    loadPublicCompanyInfo(),
    loadPublicLaunchOffer(),
  ]);
  return (
    <PublicPricingScreen
      initialData={pricing}
      initialCompanyInfo={companyInfo}
      initialOffer={offer}
    />
  );
}
