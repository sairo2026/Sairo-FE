import { http, HttpResponse } from "msw";
import { mockErrors } from "../error-responses";
import { billingHandlers } from "./billing";
import { accountHandlers } from "./account";
import { calendarHandlers } from "./calendar";
import { authHandlers } from "./auth";
import { customerHandlers } from "./customer";
import { customerActivityHandlers } from "./customer-activity";
import { memberHandoverHandlers } from "./member-handover";
import { migrationHandlers } from "./migration";
import { migrationSupportHandlers } from "./migration-support";
import { importSessionHandlers } from "./import-sessions";
import { homeOverviewHandlers } from "./home-overview";
import { quickRecordHandlers } from "./quick-records";
import { legalNoticeHandlers } from "./legal-notices";
import { openTaskHandlers } from "./open-tasks";
import { officeHandlers } from "./office";
import { officeExtraHandlers } from "./office-extra";
import { legalIdentityHandlers } from "./legal-identity";
import { addressHandlers } from "./address";
import { bulkJobHandlers } from "./bulk-jobs";
import { propertyHandlers } from "./property";
import { recordScopeHandlers } from "./record-scope";
import { propertyBuildingHandlers } from "./property-buildings";
import { settingsHandlers } from "./settings";
import { viewPreferenceHandlers } from "./view-preferences";
import { workFeatureHandlers } from "./work-features";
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
import { workTransferHandlers } from "./work-transfer";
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
import { opsFileRetentionHandlers } from "./ops-file-retention";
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
  ...officeExtraHandlers,
  ...officeHandlers,
  ...memberHandoverHandlers,
  ...quickRecordHandlers,
  ...legalIdentityHandlers,
  ...legalNoticeHandlers,
  ...subprocessingConsentHandlers,
  // 묶음 업로드(sessionId)는 일반 업로드보다 먼저 받고, 아니면 다음 처리기로 넘긴다.
  ...importSessionHandlers,
  ...migrationHandlers,
  ...migrationSupportHandlers,
  ...workFeatureHandlers,
  ...viewPreferenceHandlers,
  ...supportHandlers,
  ...addressHandlers,
  ...propertyHandlers,
  ...propertyBuildingHandlers,
  ...customerHandlers,
  ...customerActivityHandlers,
  ...bulkJobHandlers,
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
  ...homeOverviewHandlers,
  ...openTaskHandlers,
  ...workTransferHandlers,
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
  ...opsFileRetentionHandlers,
  ...opsContentHandlers,
  ...opsSystemHandlers,

  // 일괄 작업이 없는 서버처럼 답한다. 일괄 작업 모의가 앞에 있으면 그쪽이 먼저 답한다.
  http.get("/api/bulk-jobs", () => mockErrors.notFound()),
];
