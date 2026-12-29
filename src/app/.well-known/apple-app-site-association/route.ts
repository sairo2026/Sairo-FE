import { appLinkResponse, appleAppSiteAssociation } from "@/shared/lib/app-links";

export const dynamic = "force-dynamic";

export function GET() {
  return appLinkResponse(appleAppSiteAssociation(process.env));
}
