#!/usr/bin/env bash
set -euo pipefail

[[ "${CI:-}" == true && "$API_PROXY_TARGET" == "http://127.0.0.1:8080" ]]
[[ "$NEXT_PUBLIC_API_MOCKING" == disabled ]]
frontend=$(pwd)
backend=$(realpath ../backend)
private_dir=$(mktemp -d)
trap 'rm -rf -- "$private_dir"' EXIT
chmod 700 "$private_dir"
mkdir -p "$private_dir/bootstrap"
docker build -t sairo-be:ci "$backend"

runtime="$backend/deploy/db-runtime"
export SAIRO_QUOTE_BOOTSTRAP_PATH="$private_dir/bootstrap"
export SAIRO_QUOTE_FE_PATH="$frontend"
# Reuse the pinned BE's official image, isolated network, schema, grants, routing and role assertions.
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
      FRONTEND_BASE_URL: http://localhost:3000
      SAIRO_BOOTSTRAP_OPERATOR_EMAIL: bootstrap@quote-e2e.example.invalid
      SAIRO_BOOTSTRAP_OPERATOR_NAME: Isolated quote operator
      SAIRO_BOOTSTRAP_OPERATOR_INVITATION_FILE: /var/sairo/bootstrap/invitation.txt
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
