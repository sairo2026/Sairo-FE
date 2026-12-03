import type { ComponentProps } from "react";
import { loadPublicCompanyInfo } from "@/shared/lib/server-public-data";
import { LegalDocumentScreen } from "./legal-document-screen";

export async function LegalDocumentScreenServer(
  props: Omit<ComponentProps<typeof LegalDocumentScreen>, "initialCompanyInfo">,
) {
  return <LegalDocumentScreen {...props} initialCompanyInfo={await loadPublicCompanyInfo()} />;
}
