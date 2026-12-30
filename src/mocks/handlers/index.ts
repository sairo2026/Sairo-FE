import { http, HttpResponse } from "msw";
import { billingHandlers } from "./billing";
import { accountHandlers } from "./account";
import { calendarHandlers } from "./calendar";
import { authHandlers } from "./auth";
import { customerHandlers } from "./customer";
import { customerActivityHandlers } from "./customer-activity";
import { memberHandoverHandlers } from "./member-handover";
import { migrationHandlers } from "./migration";
import { migrationSupportHandlers } from "./migration-support";
import { homeOverviewHandlers } from "./home-overview";
import { quickRecordHandlers } from "./quick-records";
import { legalNoticeHandlers } from "./legal-notices";
import { openTaskHandlers } from "./open-tasks";
import { officeHandlers } from "./office";
import { addressHandlers } from "./address";
import { propertyHandlers } from "./property";
import { recordScopeHandlers } from "./record-scope";
import { settingsHandlers } from "./settings";
import { workFeatureHandlers } from "./work-features";
import { subprocessingConsentHandlers } from "./subprocessing-consent";
import { supportHandlers } from "./support";
import { visitHandlers } from "./visit";
import { visitContactHandlers } from "./visit-contact";
import { visitFollowHandlers } from "./visit-follow";
import { visitGuestConsentHandlers } from "./visit-guest-consent";
import { visitRequestHandlers } from "./visit-request";
import { visitApproverHandlers } from "./visit-approver";
import { visitReviewHandlers } from "./visit-review";
import { workHandlers } from "./work";
import { workTransferHandlers } from "./work-transfer";
import { workSharingHandlers } from "./work-sharing";
import { contractHandlers } from "./contract";
import { contractExtraHandlers } from "./contract-extra";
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

  ...recordScopeHandlers,
  ...billingHandlers,
  ...authHandlers,
  ...calendarHandlers,
  ...accountHandlers,
  ...settingsHandlers,
  ...officeHandlers,
  ...memberHandoverHandlers,
  ...quickRecordHandlers,
  ...legalNoticeHandlers,
  ...subprocessingConsentHandlers,
  ...migrationHandlers,
  ...migrationSupportHandlers,
  ...workFeatureHandlers,
  ...supportHandlers,
  ...addressHandlers,
  ...propertyHandlers,
  ...customerHandlers,
  ...customerActivityHandlers,
  ...visitHandlers,
  ...visitApproverHandlers,
  ...visitRequestHandlers,
  ...visitFollowHandlers,
  ...visitGuestConsentHandlers,
  ...visitContactHandlers,
  ...visitReviewHandlers,
  ...homeOverviewHandlers,
  ...openTaskHandlers,
  ...workTransferHandlers,
  ...workHandlers,
  ...workSharingHandlers,
  ...contractHandlers,
  ...contractExtraHandlers,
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
