import { androidAssetLinks, appLinkResponse } from "@/shared/lib/app-links";

export const dynamic = "force-dynamic";

export function GET() {
  return appLinkResponse(androidAssetLinks(process.env));
}
