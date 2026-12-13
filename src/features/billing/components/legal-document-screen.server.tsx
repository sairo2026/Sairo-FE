import type { ComponentProps } from "react";
import { legalRequestTime } from "@/shared/legal/registry";
import { loadPublicCompanyInfo } from "@/shared/lib/server-public-data";
import { LegalDocumentScreen } from "./legal-document-screen";

export async function LegalDocumentScreenServer(
  props: Omit<ComponentProps<typeof LegalDocumentScreen>, "initialCompanyInfo">,
) {
  return (
    <LegalDocumentScreen
      asOf={legalRequestTime()}
      {...props}
      initialCompanyInfo={await loadPublicCompanyInfo()}
    />
  );
}
