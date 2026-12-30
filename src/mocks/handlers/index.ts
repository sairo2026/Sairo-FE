import { http, HttpResponse } from "msw";
import { billingHandlers } from "./billing";
import { accountHandlers } from "./account";
import { authHandlers } from "./auth";
import { customerHandlers } from "./customer";
import { migrationHandlers } from "./migration";
import { migrationSupportHandlers } from "./migration-support";
import { legalNoticeHandlers } from "./legal-notices";
import { officeHandlers } from "./office";
import { addressHandlers } from "./address";
import { propertyHandlers } from "./property";
import { settingsHandlers } from "./settings";
import { subprocessingConsentHandlers } from "./subprocessing-consent";
import { supportHandlers } from "./support";
import { visitHandlers } from "./visit";
import { visitCobrokerageHandlers } from "./visit-cobrokerage";
import { visitContactHandlers } from "./visit-contact";
import { visitDirectHandlers } from "./visit-direct";
import { visitFollowHandlers } from "./visit-follow";
import { visitGuestConsentHandlers } from "./visit-guest-consent";
import { visitRequestHandlers } from "./visit-request";
import { visitApproverHandlers } from "./visit-approver";
import { visitReviewHandlers } from "./visit-review";
import { visitStaffHandlers } from "./visit-staff";
import { workHandlers } from "./work";
import { workSharingHandlers } from "./work-sharing";
import { contractHandlers } from "./contract";
import { contractExtraHandlers } from "./contract-extra";
import { contractNoticeHandlers } from "./contract-notices";
import { opsSessionHandlers } from "./ops-session";
import { opsHomeHandlers } from "./ops-home";
import { opsRegistrationHandlers } from "./ops-registrations";
import { opsOwnerTransferHandlers } from "./ops-owner-transfers";
import { opsRawAccessHandlers } from "./ops-raw-access";
import { opsOperatorHandlers } from "./ops-operators";
import { opsLaunchPolicyHandlers } from "./ops-launch-policies";
import { opsPaidPromotionHandlers } from "./ops-paid-promotions";
import { opsSupportHandlers } from "./ops-support";
import { opsBillingHandlers } from "./ops-billing";
import { opsMigrationHandlers } from "./ops-migration";
import { opsPrivacyHandlers } from "./ops-privacy";
import { opsContentHandlers } from "./ops-content";
import { opsSystemHandlers } from "./ops-system";

export const launchAvailabilityFixture = {
  memberSignup: true,
  officeAdmission: true,
  customerIntake: true,
  customerEmailVerification: true,
};

export const handlers = [
  http.get("/api/public/launch-availability", () =>
    HttpResponse.json(launchAvailabilityFixture, { headers: { "Cache-Control": "no-store" } }),
  ),

  ...billingHandlers,
  ...authHandlers,
  ...accountHandlers,
  ...settingsHandlers,
  ...officeHandlers,
  ...legalNoticeHandlers,
  ...subprocessingConsentHandlers,
  ...migrationHandlers,
  ...migrationSupportHandlers,
  ...supportHandlers,
  ...addressHandlers,
  ...propertyHandlers,
  ...customerHandlers,
  ...visitHandlers,
  ...visitApproverHandlers,
  ...visitRequestHandlers,
  ...visitFollowHandlers,
  ...visitGuestConsentHandlers,
  ...visitContactHandlers,
  ...visitDirectHandlers,
  ...visitStaffHandlers,
  ...visitCobrokerageHandlers,
  ...visitReviewHandlers,
  ...workHandlers,
  ...workSharingHandlers,
  ...contractHandlers,
  ...contractExtraHandlers,
  ...contractNoticeHandlers,
  ...opsSessionHandlers,
  ...opsHomeHandlers,
  ...opsRegistrationHandlers,
  ...opsOwnerTransferHandlers,
  ...opsRawAccessHandlers,
  ...opsOperatorHandlers,
  ...opsLaunchPolicyHandlers,
  ...opsPaidPromotionHandlers,
  ...opsSupportHandlers,
  ...opsBillingHandlers,
  ...opsMigrationHandlers,
  ...opsPrivacyHandlers,
  ...opsContentHandlers,
  ...opsSystemHandlers,
];
