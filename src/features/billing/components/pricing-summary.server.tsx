import { loadPublicLaunchOffer, loadPublicPricing } from "@/shared/lib/server-public-data";
import { PricingSummary } from "./pricing-summary";

export async function PricingSummaryServer() {
  const [pricing, offer] = await Promise.all([loadPublicPricing(), loadPublicLaunchOffer()]);
  return <PricingSummary initialData={pricing} initialOffer={offer} />;
}
