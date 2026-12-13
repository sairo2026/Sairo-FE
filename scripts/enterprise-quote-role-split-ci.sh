#!/usr/bin/env bash
set -euo pipefail

[[ "${CI:-}" == true && "$API_PROXY_TARGET" == "http://127.0.0.1:8080" ]]
[[ "$NEXT_PUBLIC_API_MOCKING" == disabled ]]
frontend=$(pwd)
backend=$(realpath ../backend)
private_dir=$(mktemp -d)
trap 'rm -rf -- "$private_dir"' EXIT
chmod 700 "$private_dir"
export E2E_FIXTURE_TOKEN
E2E_FIXTURE_TOKEN=$(openssl rand -hex 32)

(cd "$backend" && ./gradlew testClasses --no-daemon --max-workers=2)
fixture_root="$private_dir/fixture"
fixture_package="$fixture_root/com/sairo/be/e2e"
mkdir -p "$fixture_package" "$private_dir/bootstrap"
for name in E2EIntegrationIsolation E2EMessagesController; do
  cp "$backend/build/classes/java/test/com/sairo/be/e2e/$name.class" "$fixture_package/"
done
chmod -R a+rX "$fixture_root"
docker build -t sairo-be:ci "$backend"

runtime="$backend/deploy/db-runtime"
export SAIRO_QUOTE_FIXTURE_PATH="$fixture_root"
export SAIRO_QUOTE_BOOTSTRAP_PATH="$private_dir/bootstrap"
export SAIRO_QUOTE_FE_PATH="$frontend"
# Reuse the pinned BE's official image, isolated network, schema, grants, routing and role assertions.
# This overlay loads the synthetic inbox only in the operator process.
cat > "$runtime/compose.fe-quote.yml" <<'YAML'
services:
  member:
    environment:
      SAIRO_BILLING_LAUNCH_OFFER_PUBLISHED: "true"
    command:
      - --sairo.db.runtime-mode=MEMBER
      - --sairo.batch.enabled=false
      - --sairo.support.enterprise-lead-intake-enabled=true
      - --sairo.support.enterprise-quote-acceptance-enabled=true
      - --sairo.billing.charging-started=false
  operator:
    environment:
      SPRING_PROFILES_ACTIVE: db-runtime-smoke,local-e2e
      E2E_FIXTURE_TOKEN: ${E2E_FIXTURE_TOKEN:?}
      FRONTEND_BASE_URL: http://localhost:3000
      SAIRO_BOOTSTRAP_OPERATOR_EMAIL: bootstrap@quote-e2e.example.invalid
      SAIRO_BOOTSTRAP_OPERATOR_INVITATION_FILE: /var/sairo/bootstrap/invitation.txt
    volumes:
      - ${SAIRO_QUOTE_FIXTURE_PATH:?}:/e2e-fixture:ro
    entrypoint: [java, "-Dloader.path=/e2e-fixture", -cp, app.jar, org.springframework.boot.loader.launch.PropertiesLauncher]
    command:
      - --sairo.db.runtime-mode=OPERATOR
      - --sairo.batch.enabled=true
      - --sairo.bootstrap.operator.enabled=true
      - --sairo.billing.charging-started=false
  router:
    networks: [isolated, browser-ingress]
    ports:
      - "127.0.0.1:8080:8080"
networks:
  browser-ingress:
    driver: bridge
YAML
sed -i '/~\^\[\^:\]+:\/api\/ops/a\    ~^[^:]+:/api/__e2e/messages/  operator;' "$runtime/smoke-nginx.conf"
grep -F ':/api/__e2e/messages/' "$runtime/smoke-nginx.conf" >/dev/null
# Invoke the browser before the official smoke runner cleans up the containers.
sed -i 's/-f "$workdir\/compose.smoke.yml")/-f "$workdir\/compose.smoke.yml" -f "$workdir\/compose.fe-quote.yml")/' "$runtime/smoke.sh"
grep -F 'compose.fe-quote.yml' "$runtime/smoke.sh" >/dev/null
cat >> "$runtime/smoke.sh" <<'SMOKE'

# The BE boundary smoke fixture only publishes PERSONAL. The real pricing
# page requires all three approved plan versions before it shows intake.
migrator <<'QUOTE_FIXTURE'
INSERT INTO public.billing_flat_rate_price_version
    (plan_code, revision, member_limit, displayed_monthly_amount_won, vat_included, vat_rate_bp,
     terms_code, terms_version, terms_content_hash, effective_at, approval_reference)
SELECT seeded.code, 1, seeded.members, seeded.amount, true, 1000,
       terms.terms_code, terms.terms_version, terms.content_hash, terms.effective_at, 'synthetic-fe-quote'
FROM (VALUES ('PRO', 3, 59000), ('BUSINESS', 5, 79000)) AS seeded(code, members, amount)
CROSS JOIN (
    SELECT terms_code, terms_version, content_hash, effective_at
    FROM public.terms_catalog
    WHERE terms_code = 'SUBSCRIPTION_PURCHASE' AND effective_at <= now()
    ORDER BY effective_at DESC, terms_version DESC LIMIT 1
) terms
ON CONFLICT DO NOTHING;
QUOTE_FIXTURE
curl --silent --show-error --fail --max-time 8 http://127.0.0.1:8080/api/public/launch-offer |
  jq -e '.published and .businessMaxAvailableForInquiry and (.plans | length == 3)' >/dev/null
curl --silent --show-error --fail --max-time 8 http://127.0.0.1:8080/api/enterprise-leads/notice |
  jq -e '.intakeOpen' >/dev/null
echo 'SAIRO-EVIDENCE isolated quote pricing and notice prerequisites were served'
export E2E_DB_CONTAINER
E2E_DB_CONTAINER=$("${compose[@]}" ps -q db)
export E2E_DB_NAME=boundary_test E2E_PORT=3000 E2E_API_ORIGIN=http://127.0.0.1:8080
export E2E_ENTERPRISE_LEAD_NOTICE=1 E2E_ENTERPRISE_QUOTE_ROLE_SPLIT=1
export E2E_BOOTSTRAP_INVITATION_FILE="$SAIRO_QUOTE_BOOTSTRAP_PATH/invitation.txt"
export E2E_OPERATOR_STATE="$SAIRO_QUOTE_BOOTSTRAP_PATH/playwright-operators.json"
umask 077
"${compose[@]}" exec -T operator cat /var/sairo/bootstrap/invitation.txt >"$E2E_BOOTSTRAP_INVITATION_FILE"
test -s "$E2E_BOOTSTRAP_INVITATION_FILE"
cd "$SAIRO_QUOTE_FE_PATH"
# Fixture and invitation artifacts remain local and are never uploaded as failure artifacts.
set +e
npx playwright test --config=playwright.real.config.ts --trace off \
  --reporter=json e2e-real/enterprise-lead-notice.spec.ts >"$SAIRO_QUOTE_BOOTSTRAP_PATH/result.json"
result=$?
set -e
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
  }' "$SAIRO_QUOTE_BOOTSTRAP_PATH/result.json"
if (( result != 0 )); then
  grep -o 'SAIRO-EVIDENCE [^"\\]*' "$SAIRO_QUOTE_BOOTSTRAP_PATH/result.json" | tail -20 || true
fi
exit "$result"
SMOKE
bash "$runtime/smoke.sh"
