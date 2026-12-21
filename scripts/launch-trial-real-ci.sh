#!/usr/bin/env bash
set -euo pipefail
umask 077

# This flow intentionally starts a disposable BE and DB on a GitHub-hosted runner only.
[[ "${GITHUB_ACTIONS:-}" == "true" && "${RUNNER_ENVIRONMENT:-}" == "github-hosted" ]]
[[ "$API_PROXY_TARGET" == 'http://127.0.0.1:8080' && "$NEXT_PUBLIC_API_MOCKING" == 'disabled' ]]

backend_path="$GITHUB_WORKSPACE/backend"
[[ "$(git -C "$backend_path" rev-parse HEAD)" == "$LAUNCH_BE_REF" ]]
printf 'FE commit: %s\nFE tree: %s\nBE commit: %s\nBE tree: %s\n' \
  "$(git rev-parse HEAD)" "$(git rev-parse 'HEAD^{tree}')" \
  "$LAUNCH_BE_REF" "$(git -C "$backend_path" rev-parse 'HEAD^{tree}')"

private_dir=$(mktemp -d "$RUNNER_TEMP/sairo-launch.XXXXXXXX")
export E2E_PORT=3000 E2E_API_ORIGIN=http://127.0.0.1:8080
# 동의 제한 정책 시험은 동의 시험과 같은 BE에서 함께 돌리지 않는다. 동의 시험이 필수 동의를 철회한 사무소로 고객을 만들기 때문이다.
if [[ "${E2E_PRIVACY_CONSENT:-0}" == 1 && "${E2E_PRIVACY_RESTRICTION:-0}" == 1 ]]; then
  echo 'privacy_consent_flags and privacy_restriction_policy must not run together.' >&2
  exit 1
fi
export E2E_DB_CONTAINER=sairo-launch-postgres E2E_DB_NAME=sairo_launch_e2e
export E2E_REDIS_CONTAINER=sairo-launch-redis E2E_REDIS_DB=0
export E2E_BOOTSTRAP_INVITATION_FILE="$private_dir/invitation.txt"
export E2E_OPERATOR_STATE="$private_dir/operator.json"
# 개인정보 동의 시험과 대규모 성능 측정은 launch-trial이 만든 0원 격리 사무소(journey world)를 이어 쓴다.
# 이 파일이 없으면 ensureWorld가 결제 시험용 유료 사무소를 새로 만들어 무과금 점검이 깨진다.
if [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 || "${E2E_PRIVACY_CONSENT:-0}" == 1 \
  || "${E2E_PRIVACY_RESTRICTION:-0}" == 1 || "${E2E_BROWSER_SCALE:-0}" == 1 \
  || "${E2E_MANUAL_SCREENSHOTS:-0}" == 1 ]]; then
  export E2E_JOURNEY_WORLD="$private_dir/journey-world.json"
  export E2E_EVIDENCE_DIR="$private_dir/evidence"
fi
# 매뉴얼 스크린샷은 합성 자료만 담으며 워크플로가 산출물로 올릴 수 있게 작업 폴더 아래에 둔다(비밀·실데이터 없음).
if [[ "${E2E_MANUAL_SCREENSHOTS:-0}" == 1 ]]; then
  export E2E_EVIDENCE_DIR="$GITHUB_WORKSPACE/manual-screenshots"
  mkdir -p "$E2E_EVIDENCE_DIR"
fi
# 구글 시트 내보내기 모양의 합성 파일 이전 시험: 합성 예시 파일·결과 JSON·화면을 산출물로 올릴 수 있게 작업 폴더 아래에 둔다(합성 자료만).
if [[ "${E2E_IMPORT_SCENARIOS:-0}" == 1 ]]; then
  export E2E_EVIDENCE_DIR="$GITHUB_WORKSPACE/import-scenarios"
  mkdir -p "$E2E_EVIDENCE_DIR"
fi
# 가입·운영자 승인·OPS 화면 순회 시험: 합성 화면·manifest를 산출물로 올릴 수 있게 작업 폴더 아래에 둔다(합성 자료만, 비밀·결제정보 없음).
if [[ "${E2E_ONBOARDING_WALK:-0}" == 1 ]]; then
  export E2E_EVIDENCE_DIR="$GITHUB_WORKSPACE/onboarding-walk"
  mkdir -p "$E2E_EVIDENCE_DIR"
fi
if [[ "${E2E_PRICE_FLOW:-0}" == 1 ]]; then
  export E2E_EVIDENCE_DIR="$GITHUB_WORKSPACE/price-flow"
  mkdir -p "$E2E_EVIDENCE_DIR"
fi
export E2E_RUNTIME_DIR="$private_dir/fixtures"
export E2E_FIXTURE_TOKEN
E2E_FIXTURE_TOKEN=$(openssl rand -hex 32)
export POSTGRES_PASSWORD POSTGRES_USER=sairo_local POSTGRES_DB="$E2E_DB_NAME"
POSTGRES_PASSWORD=$(openssl rand -hex 32)
printf '::add-mask::%s\n' "$E2E_FIXTURE_TOKEN" "$POSTGRES_PASSWORD"
# 비회원 동의 기록의 정보주체 식별 키. 이 일회용 BE 프로세스에서만 쓰고 어디에도 남기지 않는다.
guest_consent_subject_key=
if [[ "${E2E_PRIVACY_CONSENT:-0}" == 1 ]]; then
  guest_consent_subject_key=$(openssl rand -hex 32)
  printf '::add-mask::%s\n' "$guest_consent_subject_key"
fi

cleanup() {
  if [[ -n "${frontend_pid:-}" ]]; then kill -- "-$frontend_pid" 2>/dev/null || true; fi
  if [[ -n "${backend_pid:-}" ]]; then kill -- "-$backend_pid" 2>/dev/null || true; fi
  if [[ -n "${postgres_id:-}" ]]; then docker stop "$postgres_id" >/dev/null 2>&1 || true; fi
  if [[ -n "${redis_id:-}" ]]; then docker stop "$redis_id" >/dev/null 2>&1 || true; fi
  rm -rf -- "$private_dir"
}
trap cleanup EXIT

postgres_id=$(docker run --detach --rm --name "$E2E_DB_CONTAINER" \
  --publish 127.0.0.1:5432:5432 --env POSTGRES_PASSWORD --env POSTGRES_USER --env POSTGRES_DB \
  postgres:17-alpine)
redis_id=$(docker run --detach --rm --name "$E2E_REDIS_CONTAINER" \
  --publish 127.0.0.1:6379:6379 redis:7.4-alpine)

for attempt in {1..30}; do
  if docker exec "$E2E_DB_CONTAINER" pg_isready -q -U "$POSTGRES_USER" -d "$E2E_DB_NAME" \
     && docker exec "$E2E_REDIS_CONTAINER" redis-cli ping | grep -qx PONG; then
    break
  fi
  if ((attempt == 30)); then
    echo 'Disposable PostgreSQL or Redis did not start.' >&2
    exit 1
  fi
  sleep 2
done

# The legacy launch scenario exercises the original calendar date. Newer migrations stamp the
# special-issuance pause with PostgreSQL time, so use that same clock for the paused scenario.
wall_clock_fixture=${E2E_SPECIAL_ISSUANCE_PAUSED:-0}
export E2E_CLOCK_OFFSET_MS
E2E_CLOCK_OFFSET_MS=0
if [[ "$wall_clock_fixture" != 1 ]]; then
  fixture_start_ms=$(date -u --date='2026-12-07T02:00:00Z' +%s%3N)
  E2E_CLOCK_OFFSET_MS=$((fixture_start_ms - $(date -u +%s%3N)))
fi
cat >"$backend_path/src/test/java/com/sairo/be/e2e/LaunchTrialBrowserClock.java" <<'JAVA'
package com.sairo.be.e2e;

import java.time.Clock;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;

@Configuration(proxyBeanMethods = false)
@Profile("local & local-e2e & !prod & !migrate")
class LaunchTrialBrowserClock {
  @Bean
  @Primary
  Clock launchTrialBusinessClock(@Value("${E2E_CLOCK_OFFSET_MS}") long offsetMillis) {
    return Clock.offset(Clock.systemUTC(), Duration.ofMillis(offsetMillis));
  }
}
JAVA

# Start the packaged application with the browser fixtures in a separate loader path. The full
# Gradle test runtime contains unrelated Spring configurations and must stay out of the process.
cat >"$private_dir/fixtures.init.gradle" <<'GRADLE'
gradle.projectsEvaluated {
    def backend = gradle.rootProject
    def fixtureRoot = backend.file(System.getenv('E2E_RUNTIME_DIR'))
    backend.tasks.register('prepareLaunchBrowserFixtures', Sync) {
        dependsOn backend.tasks.named('testClasses')
        into fixtureRoot
        from(backend.sourceSets.test.output.classesDirs) {
            include 'com/sairo/be/e2e/E2EMessagesController.class'
            include 'com/sairo/be/e2e/E2EIntegrationIsolation.class'
            include 'com/sairo/be/e2e/LaunchTrialBrowserClock.class'
        }
        from(backend.sourceSets.test.output.resourcesDir) {
            include 'application-local-e2e.properties'
        }
    }
}
GRADLE

report_backend_start_failure() {
  echo 'The pinned BE did not become healthy. Detected error classes and conflicting bean names:' >&2
  grep -Eo '\b[A-Za-z]*(Exception|Error)\b' "$private_dir/backend.log" | sort -u | head -n 12 >&2 || true
  sed -nE "s/.*The bean '([A-Za-z0-9_.$-]+)'.*/Conflicting bean: \1/p" "$private_dir/backend.log" \
    | sort -u | head -n 6 >&2 || true
  grep -Eo 'com/sairo(/[A-Za-z0-9_.$-]+)+\.class' "$private_dir/backend.log" \
    | sort -u | head -n 8 >&2 || true
}

if ! (cd "$backend_path" && ./gradlew -I "$private_dir/fixtures.init.gradle" \
  bootJar prepareLaunchBrowserFixtures --no-daemon --max-workers=2) >"$private_dir/backend.log" 2>&1; then
  report_backend_start_failure
  # 빌드 단계 실패는 컴파일·의존성 문제라 비밀값이 없다. 원인 파악을 위해 끝부분만 낸다.
  echo 'Gradle build output (tail):' >&2
  tail -n 30 "$private_dir/backend.log" | cut -c1-300 >&2 || true
  exit 1
fi
mapfile -t boot_jars < <(find "$backend_path/build/libs" -maxdepth 1 -type f -name '*.jar' ! -name '*-plain.jar')
[[ "${#boot_jars[@]}" == 1 ]]

(
  cd "$backend_path"
  export SPRING_PROFILES_ACTIVE=local,local-e2e SERVER_ADDRESS=127.0.0.1 SERVER_PORT=8080
  export LOCAL_DB_HOST=127.0.0.1 LOCAL_DB_NAME="$E2E_DB_NAME"
  export LOCAL_DB_USERNAME="$POSTGRES_USER" LOCAL_DB_PASSWORD="$POSTGRES_PASSWORD"
  export REDIS_HOST=127.0.0.1 FRONTEND_BASE_URL="http://localhost:$E2E_PORT"
  export KAKAO_REDIRECT_URI_LOCAL="$FRONTEND_BASE_URL/api/auth/kakao/callback"
  export SAIRO_INTEGRATIONS_KAKAO_OAUTH=stub
  export SAIRO_BOOTSTRAP_OPERATOR_ENABLED=true
  export SAIRO_BOOTSTRAP_OPERATOR_EMAIL=bootstrap@launch-e2e.example.invalid
  export SAIRO_BOOTSTRAP_OPERATOR_INVITATION_FILE="$E2E_BOOTSTRAP_INVITATION_FILE"
  export SAIRO_BILLING_CHARGING_STARTED=false
  if [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ]]; then
    export SAIRO_BILLING_WITHDRAWAL_ORIGINALS_ENABLED=true
    export SAIRO_BILLING_WITHDRAWAL_ORIGINALS_SYNTHETIC_SCHEDULES=true
  fi
  if [[ "$wall_clock_fixture" == 1 ]]; then
    export SAIRO_BILLING_LEGACY_PURCHASE_ENABLED=false
  fi
  export SAIRO_BILLING_LAUNCH_OFFER_PUBLISHED=true SAIRO_BILLING_LAUNCH_PROMOTION_ENABLED=true
  export SAIRO_BILLING_FLAT_RATE_QUOTE_ACCEPTANCE_ENABLED=true
  export SAIRO_BILLING_LAUNCH_TRIAL_ENTITLEMENT_ENABLED=true
  export SAIRO_BILLING_LAUNCH_PROMOTION_SERVICE_AVAILABLE_AT='2026-12-07T01:00:00Z'
  if [[ "${E2E_PRICE_FLOW:-0}" == 1 ]]; then
    # 삼성 가격 흐름 시험: 출시 유료 프로모션(첫 결제 50% 할인·이후 3개월 무료) 신청 경로를 이 일회용 CI BE에서만 연다.
    export SAIRO_BILLING_LAUNCH_PAID_PROMOTION_ENABLED=true
    # 운영 설정(application-prod.yml)과 같게 옛 구형 요금 구매 경로는 닫는다. 출시 무료 프로모션·무료 체험 이용권·정액 견적 수락은
    # 출시 유료 프로모션과 배타(승인 직후 사무소가 OTHER_BENEFIT로 막힘)이므로 이 시험 스택에서는 닫는다(BE 확인 12/21).
    export SAIRO_BILLING_LEGACY_PURCHASE_ENABLED=false
    export SAIRO_BILLING_LAUNCH_PROMOTION_ENABLED=false
    export SAIRO_BILLING_LAUNCH_TRIAL_ENTITLEMENT_ENABLED=false
    export SAIRO_BILLING_FLAT_RATE_QUOTE_ACCEPTANCE_ENABLED=false
  fi
  if [[ "${E2E_ENTERPRISE_LEAD_NOTICE:-0}" == 1 ]]; then
    export SAIRO_SUPPORT_ENTERPRISE_LEAD_INTAKE_ENABLED=true SAIRO_SUPPORT_LEAD_NOTIFY_EMAIL=''
  fi
  if [[ "${E2E_PRIVACY_CONSENT:-0}" == 1 ]]; then
    # 이 일회용 CI BE에만 적용한다. 이행 기간은 먼 날짜, 종료 후 방침은 미정으로 두어 다른 시험의 업무를 막지 않는다.
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_ENABLED=true
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_CUSTOMER_EMAIL_GATE=true
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_GRACE_ENDS_ON=2099-12-31
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_POST_GRACE_POLICY=UNDECIDED
    export SAIRO_PRIVACY_GUEST_CONSENT_ENABLED=true
    export SAIRO_PRIVACY_GUEST_FOLLOWUP_ENABLED=true
    export SAIRO_PRIVACY_GUEST_CONSENT_CUSTOMER_EMAIL_GATE=true
    export SAIRO_PRIVACY_GUEST_CONSENT_SUBJECT_HMAC_SECRET="$guest_consent_subject_key"
  fi
  if [[ "${E2E_PRIVACY_RESTRICTION:-0}" == 1 ]]; then
    # 이 일회용 CI BE에만 적용한다. 제한 정책을 켜되 이행 기간 종료일과 신규 승인 시행일은 먼 날짜로 두어
    # 다른 시험이 만드는 사무소는 막지 않는다. 시험이 격리 사무소 하나의 승인일·필수 동의 철회로만 제한을 만든다.
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_ENABLED=true
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_GRACE_ENDS_ON=2099-12-31
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_EFFECTIVE_ON=2099-12-31
    export SAIRO_PRIVACY_SUBPROCESSING_CONSENT_POST_GRACE_POLICY=RESTRICT_NEW_CUSTOMER_DATA_WRITES
  fi
  exec setsid java -Dloader.path="$E2E_RUNTIME_DIR" -cp "${boot_jars[0]}" \
    org.springframework.boot.loader.launch.PropertiesLauncher
) >"$private_dir/backend.log" 2>&1 &
backend_pid=$!

wait_for_http() {
  local url="$1" pid="$2" attempts="$3"
  for ((attempt = 0; attempt < attempts; attempt++)); do
    if curl --fail --silent --max-time 3 "$url" >/dev/null; then return; fi
    if ! kill -0 "$pid" 2>/dev/null; then return 1; fi
    sleep 2
  done
  return 1
}

if ! wait_for_http "$E2E_API_ORIGIN/actuator/health" "$backend_pid" 180; then
  report_backend_start_failure
  exit 1
fi
for attempt in {1..15}; do
  [[ -s "$E2E_BOOTSTRAP_INVITATION_FILE" ]] && break
  sleep 1
done
if [[ ! -s "$E2E_BOOTSTRAP_INVITATION_FILE" ]]; then
  echo 'The disposable BE did not create the synthetic operator invitation.' >&2
  exit 1
fi
echo 'Pinned BE healthy with a disposable operator invitation.'

sql() {
  docker exec -i "$E2E_DB_CONTAINER" psql -X -qAt -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_USER" -d "$E2E_DB_NAME" "$@"
}

# Seed only the approved test catalog and campaigns. The browser exercises the real API
# to create users, offices, quotes, and entitlements against this migrated database.
if ! sql >"$private_dir/seed.log" 2>&1 <<'SQL'; then
BEGIN;
INSERT INTO billing_flat_rate_price_version (
  plan_code, revision, member_limit, displayed_monthly_amount_won, vat_included,
  vat_rate_bp, terms_code, terms_version, terms_content_hash, effective_at, approval_reference
)
SELECT p.code, 1, p.member_limit, p.monthly_amount_won, true, 1000,
       t.terms_code, t.terms_version, t.content_hash, TIMESTAMPTZ '2026-12-07 09:00:00+09',
       'SYNTHETIC-QA-LAUNCH'
FROM billing_seat_plan p
CROSS JOIN LATERAL (
  SELECT terms_code, terms_version, content_hash
  FROM terms_catalog
  WHERE terms_code = 'SUBSCRIPTION_PURCHASE'
    AND effective_at <= TIMESTAMPTZ '2026-12-07 09:00:00+09'
  ORDER BY effective_at DESC, terms_version DESC
  LIMIT 1
) t
WHERE p.code IN ('PERSONAL', 'PRO', 'BUSINESS');

INSERT INTO promotion_campaign (
  name, code, application_starts_at, application_ends_at, free_months, status,
  created_by_operator_id, activated_by_operator_id, self_redeemable
)
SELECT 'Synthetic launch ' || fixture.offer, 'LAUNCH_DEC_2026_' || fixture.offer,
       TIMESTAMPTZ '2026-12-07 00:00:00+09', TIMESTAMPTZ '2027-04-01 00:00:00+09',
       fixture.months, 'ACTIVE', maker.id, checker.id, false
FROM (VALUES ('GENERAL', 3), ('OUTREACH', 3), ('INTERVIEW', 6)) AS fixture(offer, months)
CROSS JOIN operator_account maker
CROSS JOIN operator_account checker
WHERE maker.kakao_provider_key = 'system:seed-maker'
  AND checker.kakao_provider_key = 'system:seed-checker';

DO $assert$
BEGIN
  IF (SELECT count(*) FROM billing_flat_rate_price_version) <> 3
    OR (SELECT count(*) FROM promotion_campaign WHERE code LIKE 'LAUNCH_DEC_2026_%') <> 3
    OR NOT EXISTS (SELECT FROM flyway_schema_history WHERE version = '52' AND success)
    OR NOT EXISTS (SELECT FROM flyway_schema_history WHERE version = '53' AND success) THEN
    RAISE EXCEPTION 'A disposable launch fixture or schema migration is incomplete';
  END IF;
END;
$assert$;
COMMIT;
SQL
  echo 'Unable to prepare the three price versions and three launch campaigns in V53.' >&2
  exit 1
fi
echo 'Disposable DB has Flyway V53 and the synthetic launch catalog.'

setsid npm run start -- --hostname 127.0.0.1 --port "$E2E_PORT" >"$private_dir/frontend.log" 2>&1 &
frontend_pid=$!
if ! wait_for_http "http://127.0.0.1:$E2E_PORT/coming-soon" "$frontend_pid" 30; then
  echo 'The production FE build did not start on loopback.' >&2
  exit 1
fi
curl --fail --silent --show-error --max-time 5 "http://127.0.0.1:$E2E_PORT/api/public/launch-offer" \
  | jq -e '.published == true and .purchaseEnabled == false and (.plans | length == 3)' >/dev/null
echo 'FE proxy serves the pinned BE launch offer. Live purchase is disabled.'

run_browser_specs() {
  local status=0
  npx playwright test --config=playwright.real.config.ts "$@" \
    --project=desktop --workers=1 --reporter=json --trace off \
    >"$private_dir/playwright.json" 2>"$private_dir/playwright.stderr" || status=$?

  # Never publish raw logs or Playwright attachments containing synthetic verification links or OTPs.
  if jq -e '.stats' "$private_dir/playwright.json" >/dev/null 2>&1; then
  # 실패한 단언의 첫 줄과 대상 요소 한 줄만 낸다. 받은 값(인증 코드 등)이 든 줄은 제외하고 링크·이메일·긴 토큰·긴 숫자는 가린다.
  jq -c 'def clean: gsub("\u001b\\[[0-9;]*m"; "")
      | gsub("https?://[^\\s]+"; "[redacted]")
      | gsub("[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+"; "[redacted]")
      | gsub("[A-Za-z0-9_-]{24,}"; "[redacted]")
      | gsub("[0-9]{6,}"; "[redacted]");
    def brief: (.message // "") | clean | split("\n")
      | map(select(test("^\\s*(Locator:|- waiting for|[A-Za-z]*Error:)")) | .[0:200]) | .[0:3];
    {
    passed: .stats.expected, failed: .stats.unexpected, flaky: .stats.flaky, skipped: .stats.skipped,
    stages: [.. | objects | .stdout[]?.text? | strings | select(startswith("SAIRO-EVIDENCE ")) | clean],
    failedCases: [
      .. | objects | .specs[]? | select(any(.tests[].results[]; .status == "failed" or .status == "timedOut")) |
      {line, status: [.tests[].results[].status], errorLines: [.tests[].results[].errors[]?.location.line],
       errors: [.tests[].results[].errors[]? | {at: (((.location.file // "") | split("/") | last) + ":" + ((.location.line // 0) | tostring)), message: brief}]}
    ]
  }' "$private_dir/playwright.json" || echo 'Unable to summarize the Playwright result.' >&2
  else
    echo 'Chromium did not produce a Playwright result.' >&2
    return 1
  fi
  return "$status"
}

status=0
if [[ "${E2E_PRICE_FLOW:-0}" == 1 ]]; then
  # 가격 흐름 시험은 출시 무료 프로모션·체험 이용권을 닫은 별도 구성이라 무료 체험 시나리오(기준 시험)는 돌리지 않는다.
  echo 'Price flow mode: the launch trial baseline is not run in this configuration.'
else
  run_browser_specs e2e-real/launch-trial.spec.ts || status=$?
fi
baseline_status=$status
if ((baseline_status == 0)) && [[ "${E2E_VERIFY_PUBLIC_ENTRY:-0}" == 1 ]]; then
  run_browser_specs e2e-real/journeys-signup.spec.ts e2e-real/public-pages.spec.ts \
    e2e-real/mobile-public-link-error.spec.ts || status=$?
fi
if ((baseline_status == 0)) && [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/journeys-work.spec.ts e2e-real/journeys-roles.spec.ts \
    e2e-real/property-slice.spec.ts || status=$?
  run_browser_specs e2e-real/ops-legal-withdrawal-originals.spec.ts || status=$?
  # 합성 방문·알림을 넣고 지우므로 업무 여정의 맨 끝에 돌린다.
  run_browser_specs e2e-real/home-visit-limit.spec.ts || status=$?
fi
# 동의 시험은 철회 상태가 다른 시험으로 새지 않도록 맨 마지막에 돌린다.
if ((baseline_status == 0)) && [[ "${E2E_PRIVACY_CONSENT:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/privacy-consent.spec.ts || status=$?
fi
# 제한 정책 시험도 격리 사무소만 제한 상태로 만들므로 맨 마지막에 돌린다.
if ((status == 0)) && [[ "${E2E_PRIVACY_RESTRICTION:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/privacy-restriction.spec.ts || status=$?
fi
if ((status == 0)) && [[ "${E2E_ENTERPRISE_LEAD_NOTICE:-0}" == 1 ]]; then
  run_browser_specs e2e-real/enterprise-lead-notice.spec.ts || status=$?
fi
# 대량 자료는 다른 시험의 건수 단언을 흔들지 않도록 맨 마지막에 넣고 잰다.
if ((baseline_status == 0)) && [[ "${E2E_MANUAL_SCREENSHOTS:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/manual-screenshots.spec.ts || status=$?
fi
if ((baseline_status == 0)) && [[ "${E2E_IMPORT_SCENARIOS:-0}" == 1 ]]; then
  run_browser_specs e2e-real/import-scenarios.spec.ts || status=$?
fi
if ((baseline_status == 0)) && [[ "${E2E_PRICE_FLOW:-0}" == 1 ]]; then
  run_browser_specs e2e-real/price-flow.spec.ts || status=$?
fi
if ((baseline_status == 0)) && [[ "${E2E_ONBOARDING_WALK:-0}" == 1 ]]; then
  run_browser_specs e2e-real/onboarding-walk.spec.ts || status=$?
fi
if ((status == 0)) && [[ "${E2E_BROWSER_SCALE:-0}" == 1 ]]; then
  [[ "${E2E_BROWSER_SCALE_ROWS:-}" =~ ^[0-9]{5,7}$ ]] && ((E2E_BROWSER_SCALE_ROWS >= 20000)) \
    || { echo 'browser_scale_rows must be at least 20000.' >&2; exit 1; }
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/browser-scale.spec.ts || status=$?
  # 1만 건 너머 접근(정렬 6종·전체 훑기·오류 형태·구 번들 GET·이동 중 삭제)은 위 시험이 넣은 자료를 읽어 확인한다.
  if ((status == 0)); then
    run_browser_specs e2e-real/capped-count.spec.ts || status=$?
  fi
fi

# DB 규칙이 상태를 이유로 거절한 409의 이유 문장만 낸다(서버가 남기는 reason= 뒤 문장, 개인정보 없음).
grep -Eo 'reason=[^]]{1,200}' "$private_dir/backend.log" | sort | uniq -c | head -n 8 \
  | sed -E 's/[A-Za-z0-9_-]{24,}/[redacted]/g' || true

sql -c "
  SELECT json_build_object(
    'entitlements', (SELECT count(*) FROM billing_launch_trial_entitlement),
    'zeroWonPeriods', (SELECT count(*) FROM promotion_period WHERE charged_amount = 0),
    'chargedWon', (SELECT coalesce(sum(charged_amount), 0) FROM promotion_period),
    'invoices', (SELECT count(*) FROM billing_invoice WHERE price_version <> 'WITHDRAWAL-BROWSER-FIXTURE'),
    'syntheticWithdrawalInvoices', (SELECT count(*) FROM billing_invoice WHERE price_version = 'WITHDRAWAL-BROWSER-FIXTURE'),
    'chargeAttempts', (SELECT count(*) FROM billing_charge_attempt),
    'operatorSelfNameAudits', (SELECT count(*) FROM ops_audit_log WHERE action_type = 'OPERATOR_DISPLAY_NAME_CHANGED')
  );
"
# 무과금 보증이 깨졌을 때 원인을 찾도록 청구서·결제 시도·구독의 종류·상태·시각만 낸다(개인정보·결제 키·PG 식별자 없음).
sql -c "
  SELECT json_build_object(
    'invoices', (SELECT json_agg(json_build_object('office', office_id, 'kind', invoice_kind,
        'subscription', subscription_id, 'amount', amount, 'periodEnd', billing_period_end,
        'createdAt', to_jsonb(i)->>'created_at') ORDER BY id)
      FROM billing_invoice i WHERE price_version <> 'WITHDRAWAL-BROWSER-FIXTURE'),
    'attempts', (SELECT json_agg(json_build_object('invoice', invoice_id, 'no', attempt_no,
        'at', attempted_at, 'result', to_jsonb(a)->>'result', 'category', failure_category) ORDER BY id)
      FROM billing_charge_attempt a),
    'subscriptions', (SELECT json_agg(json_build_object('office', office_id, 'status', status,
        'trialEndsAt', trial_ends_at, 'periodEnd', current_period_end,
        'firstBillingAt', to_jsonb(s)->>'first_billing_scheduled_at',
        'createdAt', to_jsonb(s)->>'created_at') ORDER BY id) FROM subscription s)
  );
" || true
if ((status != 0)); then exit "$status"; fi
if [[ "$wall_clock_fixture" == 1 || "${E2E_PRICE_FLOW:-0}" == 1 ]]; then
  expected_entitlements='= 0'
else
  expected_entitlements='> 0'
fi
expected_withdrawal_fixtures=0
if [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ]]; then
  expected_withdrawal_fixtures=1
fi
# 도입 순회·가격 흐름 모드는 고객 화면을 보려고 격리 결제 스텁으로 결제를 일부러 만든다. 이 두 모드에서만
# '송장·결제 시도 0건' 두 항목을 빼고, 다른 모든 모드와 나머지 불변 항목은 그대로 지킨다.
no_invoice_clause="NOT EXISTS (SELECT FROM billing_invoice WHERE price_version <> 'WITHDRAWAL-BROWSER-FIXTURE') AND"
no_attempt_clause="NOT EXISTS (SELECT FROM billing_charge_attempt) AND"
if [[ "${E2E_IMPORT_SCENARIOS:-0}" == 1 || "${E2E_ONBOARDING_WALK:-0}" == 1 || "${E2E_PRICE_FLOW:-0}" == 1 ]]; then
  no_invoice_clause="true AND"
  no_attempt_clause="true AND"
fi
# 기준 시험이 만드는 운영자 표시 이름 변경 감사 1건은 가격 흐름 모드에서 기대하지 않는다.
audit_expected=1
if [[ "${E2E_PRICE_FLOW:-0}" == 1 ]]; then audit_expected=0; fi
[[ "$(sql -c "SELECT (SELECT count(*) FROM billing_launch_trial_entitlement) $expected_entitlements AND
  (SELECT count(*) FROM billing_launch_trial_entitlement) =
    (SELECT count(*) FROM promotion_period WHERE charged_amount = 0) AND
  $no_invoice_clause
  (SELECT count(*) FROM billing_invoice WHERE price_version = 'WITHDRAWAL-BROWSER-FIXTURE' AND invoice_kind = 'ONE_TIME') =
    $expected_withdrawal_fixtures AND
  (SELECT count(*) FROM billing_invoice WHERE price_version = 'WITHDRAWAL-BROWSER-FIXTURE') =
    $expected_withdrawal_fixtures AND
  $no_attempt_clause
  (SELECT count(*) FROM ops_audit_log WHERE action_type = 'OPERATOR_DISPLAY_NAME_CHANGED') = $audit_expected;")" == t ]]
