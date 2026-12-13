import type { ComponentProps } from "react";
import { findLegalDocument, legalRequestTime } from "@/shared/legal/registry";
import {
  confirmedPublicLegalVersion,
  loadPublicCompanyInfo,
} from "@/shared/lib/server-public-data";
import { LegalDocumentScreen } from "./legal-document-screen";

export async function LegalDocumentScreenServer(
  props: Omit<ComponentProps<typeof LegalDocumentScreen>, "initialCompanyInfo">,
) {
  const asOf = props.asOf ?? legalRequestTime();
  const document = findLegalDocument(props.slug);
  const activeVersion = document ? await confirmedPublicLegalVersion(document, asOf) : undefined;
  return (
    <LegalDocumentScreen
      asOf={asOf}
      activeVersion={activeVersion}
      {...props}
      initialCompanyInfo={await loadPublicCompanyInfo()}
    />
  );
}
