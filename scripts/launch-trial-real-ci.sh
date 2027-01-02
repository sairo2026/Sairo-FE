#!/usr/bin/env bash
set -euo pipefail
umask 077

# This flow intentionally starts a disposable BE and DB on a GitHub-hosted runner only.
[[ "${GITHUB_ACTIONS:-}" == "true" && "${RUNNER_ENVIRONMENT:-}" == "github-hosted" ]]
[[ "$API_PROXY_TARGET" == 'http://127.0.0.1:8080' && "$NEXT_PUBLIC_API_MOCKING" == 'disabled' ]]

# Fail before starting either disposable backend if a gateway credential was inherited.
[[ -z "${SAIRO_TOSS_SECRET_KEY:-}" && -z "${SAIRO_TOSS_LIVE_SECRET_KEY:-}" ]]
[[ -z "${TOSS_SECRET_KEY:-}" && -z "${TOSS_LIVE_SECRET_KEY:-}" ]]
[[ "${TOSS_LIVE_ROUTING_ENABLED:-false}" == false && "${SAIRO_TOSS_LIVE_ROUTING_ENABLED:-false}" == false ]]
export TOSS_LIVE_ROUTING_ENABLED=false SAIRO_TOSS_LIVE_ROUTING_ENABLED=false

backend_path="$GITHUB_WORKSPACE/backend"
[[ "$(git -C "$backend_path" rev-parse HEAD)" == "$LAUNCH_BE_REF" ]]
printf 'FE commit: %s\nFE tree: %s\nBE commit: %s\nBE tree: %s\n' \
  "$(git rev-parse HEAD)" "$(git rev-parse 'HEAD^{tree}')" \
  "$LAUNCH_BE_REF" "$(git -C "$backend_path" rev-parse 'HEAD^{tree}')"

# 동의 전 상태부터 대조하는 시험과 실제로 동의를 기록하는 시험은 격리 DB를 공유할 수 없다.
if [[ ( "${E2E_PRIVACY_CONSENT:-0}" == 1 || "${E2E_PRIVACY_RESTRICTION:-0}" == 1 ) && ( "${E2E_IMPORT_PARTS:-0}" == 1 || "${E2E_VERIFY_MIGRATION_PRESERVE:-0}" == 1 || "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ) ]]; then
  echo 'Use a separate disposable office for the initial consent scenario.' >&2
  exit 1
fi
# 서버 소스가 지원하는 계약은 누락된 응답을 구버전 응답으로 간주하지 않는다.
export E2E_OPS_CONSENT=0 E2E_CONSENT_VIEWS=0 E2E_WORK_FEATURES=0
domain="$backend_path/src/main/java/com/sairo/be/domain"
if [[ -f "$domain/ops/controller/OpsConsentController.java" ]]; then
  export E2E_OPS_CONSENT=1
fi
if [[ -f "$domain/legal/controller/OfficeSubprocessingConsentController.java" ]] && grep -q 'enum StatusView' "$domain/legal/controller/OfficeSubprocessingConsentController.java"; then
  export E2E_CONSENT_VIEWS=1
fi
# 업무 단건 조회와 삭제 전 안내는 기능 목록을 주는 서버부터 있다.
if [[ -f "$domain/task/controller/WorkFeatureController.java" ]]; then
  export E2E_WORK_FEATURES=1
fi
# 운영 기준본과 새 스키마에 맞춘 복귀판(30082f9b)의 구계약만 명시한다. 새 서버가 이전 정책으로 돌아가도 기대치를 같이 바꾸지 않는다.
case "$LAUNCH_BE_REF" in
  c5d3b4d84199eb1ed2e3afc37f32a50d40fecb22|bf9c6783e2e18ba5ef289673babe8ef5fbc8fcb1|30082f9bab58b272c01697667643c7981133b06f)
    export E2E_UNLIMITED_MONTH=0 E2E_IMPORT_LIMIT_FIELD=0 E2E_IMPORT_GRANTS=0 E2E_AGENT_IMPORT_DEFAULT=0
    png_allowlist=0
    ;;
  *)
    export E2E_UNLIMITED_MONTH=1 E2E_IMPORT_LIMIT_FIELD=1 E2E_IMPORT_GRANTS=1 E2E_AGENT_IMPORT_DEFAULT=1
    png_allowlist=1
    ;;
esac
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
if [[ "${E2E_IMPORT_PARTS:-0}" == 1 || "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 || "${E2E_PRIVACY_CONSENT:-0}" == 1 \
  || "${E2E_PRIVACY_RESTRICTION:-0}" == 1 || "${E2E_BROWSER_SCALE:-0}" == 1 \
  || "${E2E_MANUAL_SCREENSHOTS:-0}" == 1 || "${E2E_VERIFY_MIGRATION_PRESERVE:-0}" == 1 ]]; then
  export E2E_JOURNEY_WORLD="$private_dir/journey-world.json"
  export E2E_EVIDENCE_DIR="$private_dir/evidence"
fi
# 매뉴얼 스크린샷은 합성 자료만 담으며 워크플로가 산출물로 올릴 수 있게 작업 폴더 아래에 둔다(비밀·실데이터 없음).
if [[ "${E2E_MANUAL_SCREENSHOTS:-0}" == 1 ]]; then
  export E2E_EVIDENCE_DIR="$GITHUB_WORKSPACE/manual-screenshots"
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
  if [[ -n "${swap_pid:-}" ]]; then kill "$swap_pid" 2>/dev/null || true; fi
  if [[ -n "${E2E_SWAP_DIR:-}" && -s "$E2E_SWAP_DIR/web.pid" ]]; then
    kill -- "-$(<"$E2E_SWAP_DIR/web.pid")" 2>/dev/null || true
  fi
  if [[ -n "${backend_pid:-}" ]]; then kill -- "-$backend_pid" 2>/dev/null || true; fi
  if [[ -n "${E2E_SWAP_DIR:-}" && -s "$E2E_SWAP_DIR/server.pid" ]]; then
    kill -- "-$(<"$E2E_SWAP_DIR/server.pid")" 2>/dev/null || true
  fi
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
if [[ -n "${E2E_PAID_MONTHS:-}" ]]; then
  [[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$LAUNCH_BE_REF" == "$INPUT_BE_REF" ]]
  [[ "$E2E_PAID_MONTHS" == 1 || "$E2E_PAID_MONTHS" == 3 || "$E2E_PAID_MONTHS" == regular ]]
  [[ -z "${E2E_JOURNEY_WORLD:-}" && -z "${E2E_EVIDENCE_DIR:-}" ]]
  case "${E2E_PAID_PLAN:-}" in
    PERSONAL) monthly_won=39000; first_won=19500 ;;
    PRO) monthly_won=59000; first_won=29500 ;;
    BUSINESS) monthly_won=79000; first_won=39500 ;;
    *) echo 'Missing or unexpected synthetic plan' >&2; exit 1 ;;
  esac
  # Keep both PostgreSQL's ledger clock and the server clock on the disposable runner.
  wall_clock_fixture=1
fi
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
  @org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name = "e2e.paid.months")
  Object verifySyntheticGateway(com.sairo.be.global.port.PaymentGateway gateway) {
    if (!gateway.getClass().getName().equals("com.sairo.be.global.port.stub.StubPaymentGateway")) {
      throw new IllegalStateException("Only the synthetic gateway is permitted");
    }
    System.out.println("SAIRO_SYNTHETIC_GATEWAY_VERIFIED");
    return new Object();
  }

  @Bean
  @Primary
  Clock launchTrialBusinessClock(@Value("${E2E_CLOCK_OFFSET_MS}") long offsetMillis) {
    return Clock.offset(Clock.systemUTC(), Duration.ofMillis(offsetMillis));
  }
}
JAVA

if [[ "${E2E_VERIFY_RENEWAL:-0}" == 1 ]]; then
  [[ "$E2E_PAID_MONTHS" == 1 || "$E2E_PAID_MONTHS" == 3 ]]
  [[ "$E2E_CLOCK_OFFSET_MS" == 0 ]]
  export E2E_CYCLE_DIR="$private_dir/cycle"
  mkdir "$E2E_CYCLE_DIR"
  fixtures="$backend_path/src/test/java/com/sairo/be/e2e"
  # The same checkout serves every plan in turn. Accept only the file this script left before.
  [[ ! -e "$fixtures/RenewalFixture.java" ]] || cmp -s e2e-real/support/RenewalFixture.java "$fixtures/RenewalFixture.java"
  cp e2e-real/support/RenewalFixture.java "$fixtures/"
  sed -i 's/return Clock.offset(Clock.systemUTC(), Duration.ofMillis(offsetMillis));/return new RenewalFixture.MovingClock(java.time.ZoneOffset.UTC);/' "$fixtures/LaunchTrialBrowserClock.java"
  grep -Fq 'new RenewalFixture.MovingClock' "$fixtures/LaunchTrialBrowserClock.java"
fi

if [[ "${E2E_VERIFY_WEB_SWAP:-0}" == 1 || "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 ]]; then
  [[ "${E2E_VERIFY_WEB_SWAP:-0}" != "${E2E_VERIFY_SERVER_SWAP:-0}" ]]
  [[ "$E2E_PAID_MONTHS" == 3 && "$E2E_PAID_PLAN" == PRO && "${E2E_VERIFY_RENEWAL:-0}" == 0 ]]
  if [[ "${E2E_VERIFY_WEB_SWAP:-0}" == 1 ]]; then
    [[ "$(git -C "$LIVE_WEB_PATH" rev-parse HEAD)" == "$LIVE_WEB_REF" ]]
  else
    [[ "$LIVE_BE_REF" =~ ^[0-9a-f]{40}$ && "$(git -C "$LIVE_BE_PATH" rev-parse HEAD)" == "$LIVE_BE_REF" && "$LIVE_BE_REF" != "$LAUNCH_BE_REF" ]]
    printf 'Returned BE commit: %s\n' "$LIVE_BE_REF"
  fi
  [[ -z "$(git diff --name-only "$NEXT_WEB_REF" HEAD -- src public package-lock.json next.config.ts)" ]]
  export E2E_SWAP_DIR="$private_dir/swap"
  mkdir "$E2E_SWAP_DIR"
  # Hold the next approval result while a marker file exists. The fake gateway stays in place.
  cat >"$backend_path/src/test/java/com/sairo/be/e2e/WebSwapGateway.java" <<'JAVA'
package com.sairo.be.e2e;

import com.sairo.be.global.port.PaymentGateway;
import com.sairo.be.global.port.stub.StubPaymentGateway;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

@Configuration(proxyBeanMethods = false)
@Profile("local & local-e2e & !prod & !migrate")
class WebSwapGateway {
  @Bean
  ApplicationListener<ApplicationReadyEvent> heldApproval(PaymentGateway gateway) throws Exception {
    // The fake provider forgets its orders when the server restarts. Give them back before any job runs,
    // so an unanswered approval stays unanswered instead of turning into an unknown order.
    Path orders = Path.of(System.getenv("E2E_SWAP_DIR"), "orders.tsv");
    if (gateway instanceof StubPaymentGateway stub && Files.exists(orders)) {
      int known = 0;
      for (String line : Files.readAllLines(orders)) {
        String[] order = line.split("\t", -1);
        switch (order[1]) {
          case "SUCCESS" -> stub.recordApproval(order[0], order[3], Long.parseLong(order[2]));
          case "FAILED" -> stub.resolve(order[0], PaymentGateway.PaymentStatus.FAILED);
          default -> stub.resolve(order[0], PaymentGateway.PaymentStatus.VERIFYING);
        }
        known++;
      }
      System.out.println("SAIRO_SYNTHETIC_ORDERS_RESTORED " + known);
    }
    return event -> {
      if (gateway.getClass() != StubPaymentGateway.class
          || !"github-hosted".equals(System.getenv("RUNNER_ENVIRONMENT"))) {
        throw new IllegalStateException("Disposable gateway required");
      }
      StubPaymentGateway stub = (StubPaymentGateway) gateway;
      Path hold = Path.of(System.getenv("E2E_SWAP_DIR"), "gateway-hold");
      Path holding = Path.of(System.getenv("E2E_SWAP_DIR"), "gateway-holding");
      Thread worker = new Thread(() -> {
        try {
          while (true) {
            boolean wanted = Files.exists(hold);
            if (wanted != Files.exists(holding)) {
              stub.respondWith(wanted
                  ? PaymentGateway.PaymentStatus.VERIFYING
                  : PaymentGateway.PaymentStatus.SUCCEEDED);
              if (wanted) Files.createFile(holding);
              else Files.delete(holding);
            }
            Path ended = Path.of(System.getenv("E2E_SWAP_DIR"), "order-ended");
            if (Files.exists(ended)) {
              // The provider ends this order without an approval, as it does for an abandoned one.
              var field = StubPaymentGateway.class.getDeclaredField("orders");
              field.setAccessible(true);
              @SuppressWarnings("unchecked")
              var known = (java.util.Map<String, PaymentGateway.PaymentResult>) field.get(stub);
              known.put(
                  Files.readString(ended).strip(),
                  new PaymentGateway.PaymentResult(
                      PaymentGateway.PaymentStatus.FAILED, null, "ABORTED"));
              Files.move(ended, ended.resolveSibling("order-ended-known"));
            }
            Thread.sleep(100);
          }
        } catch (Exception ex) {
          System.err.println("Synthetic gateway hold stopped: " + ex.getClass().getSimpleName());
        }
      }, "synthetic-gateway-hold");
      worker.setDaemon(true);
      worker.start();
    };
  }
}
JAVA
  if [[ "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 ]]; then
    cp "$backend_path/src/test/java/com/sairo/be/e2e/"{WebSwapGateway,LaunchTrialBrowserClock}.java \
      "$LIVE_BE_PATH/src/test/java/com/sairo/be/e2e/"
  fi
fi

if [[ "${E2E_IMPORT_PARTS:-0}" == 1 ]]; then
  # The disposable storage lives in memory. Production keeps files in S3 across a restart, so keep them here too.
  export E2E_STORAGE_FILE="$private_dir/storage.bin"
  cat >"$backend_path/src/test/java/com/sairo/be/e2e/PartsStorageKeeper.java" <<'JAVA'
package com.sairo.be.e2e;

import com.sairo.be.global.port.ObjectStorage;
import com.sairo.be.global.port.stub.InMemoryObjectStorage;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("local & local-e2e & !prod & !migrate")
class PartsStorageKeeper implements DisposableBean {
  private final Map<String, byte[]> objects;
  private final Path file = Path.of(System.getenv("E2E_STORAGE_FILE"));

  @SuppressWarnings("unchecked")
  PartsStorageKeeper(ObjectStorage storage) throws Exception {
    if (storage.getClass() != InMemoryObjectStorage.class
        || !"github-hosted".equals(System.getenv("RUNNER_ENVIRONMENT"))) {
      throw new IllegalStateException("Disposable storage required");
    }
    var field = InMemoryObjectStorage.class.getDeclaredField("objects");
    field.setAccessible(true);
    objects = (Map<String, byte[]>) field.get(storage);
    if (Files.exists(file)) {
      try (var in = new ObjectInputStream(Files.newInputStream(file))) {
        objects.putAll((Map<String, byte[]>) in.readObject());
      }
      System.out.println("SAIRO_SYNTHETIC_STORAGE_RESTORED " + objects.size());
    }
  }

  @Override
  public void destroy() throws Exception {
    try (var out = new ObjectOutputStream(Files.newOutputStream(file))) {
      out.writeObject(new HashMap<>(objects));
    }
  }
}
JAVA
fi

# 합성 사진은 러너 전용 임시 디렉터리에만 둔다. 운영 저장소·서명 URL에는 접근하지 않는다.
if [[ "${E2E_VERIFY_PHOTO_PARTS:-0}" == 1 ]]; then
  # 서류 나눠 올리기는 공개 배포에서 꺼져 있으므로 따로 고른 실행에서만 서버와 웹을 함께 켠다.
  document_parts=false
  [[ "${E2E_VERIFY_DOCUMENT_PARTS:-0}" == 1 ]] && document_parts=true
  [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 && "${NEXT_PUBLIC_PROPERTY_PHOTO_PARTS_ENABLED:-}" == true \
    && "${NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED:-}" == "$document_parts" ]]
  export E2E_PHOTO_DIR="$private_dir/photos"
  mkdir "$E2E_PHOTO_DIR"
  python3 - "$E2E_PHOTO_DIR" "$png_allowlist" <<'PY'
import hashlib, pathlib, struct, sys, zlib

def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

root = pathlib.Path(sys.argv[1])
for size in (4_000_001, 10 * 1024 * 1024):
    # 10 MiB는 사설 메타데이터 없이 정상 IDAT를 나누어 정확한 크기를 맞춘다.
    # 4,000,001바이트에만 텍스트와 미등록 부가 청크를 넣어 두 세대의 제거 규칙을 확인한다.
    for width in range(2048, 2176):
        height = (size - 2048) // (1 + width * 3)
        row = b"\x00" + b"\x1a\x77\xa6" * width
        header = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        compressed = zlib.compress(row * height, 0)
        end = chunk(b"IEND", b"")
        space = size - len(header + compressed + end)
        if size == 4_000_001:
            metadata = chunk(b"tEXt", b"Comment\x00Synthetic")
            filler = chunk(b"saIr", bytes(space - len(metadata) - 24))
            tail = chunk(b"IDAT", compressed) + end
            original = header + metadata + filler + tail
            stored = header + (b"" if sys.argv[2] == "1" else filler) + tail
            break
        if space > 0 and space % 12 == 0:
            parts = space // 12
            piece = len(compressed) // parts
            tail = b"".join(chunk(b"IDAT", compressed[i*piece:(i+1)*piece if i+1 < parts else None]) for i in range(parts))
            original = stored = header + tail + end
            break
    else:
        raise RuntimeError("PNG fixture boundary unavailable")
    assert zlib.decompress(compressed) == row * height
    assert len(original) == size
    (root / f"{size}.png").write_bytes(original)
    (root / f"{size}.expected").write_text(f"{len(stored)} {hashlib.sha256(stored).hexdigest()}")
PY

  # 완료 응답 직전에 실제 격리 저장소를 다시 읽는다. 새 API나 응답 헤더를 만들지 않는다.
  cat >"$backend_path/src/test/java/com/sairo/be/e2e/LaunchPhotoObservation.java" <<'JAVA'
package com.sairo.be.e2e;

import com.sairo.be.domain.property.controller.PropertyPhotoUploadController;
import com.sairo.be.domain.property.dto.response.PropertyPhotoResponse;
import com.sairo.be.global.port.ObjectStorage;
import com.sairo.be.global.port.stub.InMemoryObjectStorage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.springframework.context.annotation.Profile;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

@Profile("local & local-e2e & !prod & !migrate")
@RestControllerAdvice(assignableTypes = PropertyPhotoUploadController.class)
class LaunchPhotoObservation implements ResponseBodyAdvice<Object> {
  private final ObjectStorage storage;

  LaunchPhotoObservation(ObjectStorage storage) {
    if (!(storage instanceof InMemoryObjectStorage)) throw new IllegalStateException("Expected local storage");
    this.storage = storage;
  }

  @Override
  public boolean supports(MethodParameter type, Class<? extends HttpMessageConverter<?>> converter) {
    return type.getParameterType() == PropertyPhotoResponse.class;
  }

  @Override
  public Object beforeBodyWrite(Object body, MethodParameter type, MediaType media,
      Class<? extends HttpMessageConverter<?>> converter, ServerHttpRequest request, ServerHttpResponse response) {
    if (body instanceof PropertyPhotoResponse photo) {
      byte[] bytes = storage.find(photo.objectKey()).orElseThrow();
      try {
        String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        Path file = Path.of(System.getenv("E2E_PHOTO_DIR"), "stored-" + photo.photoId());
        Files.writeString(file, bytes.length + " " + digest, StandardOpenOption.CREATE_NEW);
      } catch (java.io.IOException | java.security.NoSuchAlgorithmException e) {
        throw new IllegalStateException("Failed to observe synthetic photo", e);
      }
    }
    return body;
  }
}
JAVA
fi

# 일회용 로컬 저장소에서 권한 확인을 통과한 완료 응답의 합성 ZIP만 검사한다.
if [[ "${E2E_STANDARD_RETURN:-0}" == 1 ]]; then
  [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 && -f "$domain/migration/service/StandardReimportBooks.java" ]]
  export E2E_RETURN_DIR="$private_dir/return"
  mkdir "$E2E_RETURN_DIR"
  cat >"$backend_path/src/test/java/com/sairo/be/e2e/LaunchReturnObservation.java" <<'JAVA'
package com.sairo.be.e2e;

import com.sairo.be.domain.migration.controller.ExportController;
import com.sairo.be.domain.migration.dto.response.ExportResultResponse;
import com.sairo.be.global.port.ObjectStorage;
import com.sairo.be.global.port.stub.InMemoryObjectStorage;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import org.springframework.context.annotation.Profile;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

@Profile("local & local-e2e & !prod & !migrate")
@RestControllerAdvice(assignableTypes = ExportController.class)
class LaunchReturnObservation implements ResponseBodyAdvice<Object> {
  private final ObjectStorage storage;

  LaunchReturnObservation(ObjectStorage storage) {
    if (!(storage instanceof InMemoryObjectStorage)) throw new IllegalStateException("Expected local storage");
    this.storage = storage;
  }

  @Override
  public boolean supports(MethodParameter type, Class<? extends HttpMessageConverter<?>> converter) {
    return type.getParameterType() == ExportResultResponse.class;
  }

  @Override
  public Object beforeBodyWrite(Object body, MethodParameter type, MediaType media,
      Class<? extends HttpMessageConverter<?>> converter, ServerHttpRequest request, ServerHttpResponse response) {
    if (body instanceof ExportResultResponse result && "COMPLETED".equals(result.status())) {
      URI stub = URI.create(result.downloadUrl());
      if (!"storage.stub.invalid".equals(stub.getHost()) || !stub.getPath().startsWith("/exports/")) {
        throw new IllegalStateException("Expected disposable storage");
      }
      Path file = Path.of(System.getenv("E2E_RETURN_DIR"), result.exportId() + ".zip");
      byte[] bytes = storage.find(stub.getPath().substring(1)).orElseThrow();
      try {
        Files.write(file, bytes, StandardOpenOption.CREATE_NEW);
      } catch (java.nio.file.FileAlreadyExistsException e) {
        // Subsequent polls must not replace the first observed file.
      } catch (java.io.IOException e) {
        throw new IllegalStateException("Synthetic ZIP observation failed", e);
      }
    }
    return body;
  }
}
JAVA
fi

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
            include 'com/sairo/be/e2e/WebSwapGateway.class'
            include 'com/sairo/be/e2e/PartsStorageKeeper.class'
            if (System.getenv('E2E_VERIFY_RENEWAL') == '1') {
                include 'com/sairo/be/e2e/RenewalFixture.class'
                include 'com/sairo/be/e2e/RenewalFixture$MovingClock.class'
            }
            include 'com/sairo/be/e2e/LaunchPhotoObservation.class'
            include 'com/sairo/be/e2e/LaunchReturnObservation.class'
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
if [[ "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 ]]; then
  export LIVE_RUNTIME_DIR="$private_dir/live-fixtures"
  if ! (cd "$LIVE_BE_PATH" && E2E_RUNTIME_DIR="$LIVE_RUNTIME_DIR" ./gradlew -I "$private_dir/fixtures.init.gradle" \
    bootJar prepareLaunchBrowserFixtures --no-daemon --max-workers=2) >"$private_dir/backend.log" 2>&1; then
    echo 'The returned BE did not build (tail):' >&2
    tail -n 30 "$private_dir/backend.log" | cut -c1-300 >&2 || true
    exit 1
  fi
fi
if [[ "${E2E_VERIFY_PUBLIC_ENTRY:-0}" == 1 || "${E2E_MANUAL_SCREENSHOTS:-0}" == 1 ]]; then
  # 공개 온보딩 시험과 매뉴얼 촬영은 운영의 이메일 인증 경로를 재현한다.
  export E2E_EXPECT_EMAIL_ONLY_SIGNUP=1 SAIRO_DELIVERY_SMS_PROVIDER=none
fi

mapfile -t boot_jars < <(find "$backend_path/build/libs" -maxdepth 1 -type f -name '*.jar' ! -name '*-plain.jar')
[[ "${#boot_jars[@]}" == 1 ]]
if [[ "${E2E_IMPORT_PARTS:-0}" == 1 ]]; then
  # 격리 BE가 사용하는 POI를 그대로 써서 합성 XLS를 만든다. 파일은 검사가 끝나면 폐기된다.
  export E2E_PARTS_XLS="$private_dir/example.xls"
  unzip -q "${boot_jars[0]}" 'BOOT-INF/lib/*.jar' -d "$private_dir"
  cat >"$private_dir/WriteSample.java" <<'JAVA'
import java.io.FileOutputStream;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
class WriteSample {
  public static void main(String[] args) throws Exception {
    try (var book = new HSSFWorkbook(); var out = new FileOutputStream(args[0])) {
      var first = book.createSheet("다른자료");
      first.createRow(0).createCell(0).setCellValue("고객명");
      first.createRow(1).createCell(0).setCellValue("제외");
      var sheet = book.createSheet("고객");
      var head = sheet.createRow(0);
      head.createCell(0).setCellValue("고객번호");
      head.createCell(1).setCellValue("고객명");
      head.createCell(2).setCellValue("고객메모");
      for (int n=1;n<=10001;n++) {
        var row = sheet.createRow(n);
        row.createCell(0).setCellValue("000" + n);
        row.createCell(1).setCellValue("합성" + n);
        row.createCell(2).setCellValue(n + "x".repeat(416));
      }
      book.write(out);
    }
  }
}
JAVA
  java -cp "$private_dir/BOOT-INF/lib/*" "$private_dir/WriteSample.java" "$E2E_PARTS_XLS"
fi
run_path="$backend_path" run_jar="${boot_jars[0]}" run_fixtures="$E2E_RUNTIME_DIR" run_bootstrap=true
if [[ "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 ]]; then
  mapfile -t live_jars < <(find "$LIVE_BE_PATH/build/libs" -maxdepth 1 -type f -name '*.jar' ! -name '*-plain.jar')
  [[ "${#live_jars[@]}" == 1 ]]
  # Begin with the server now in production.
  run_path="$LIVE_BE_PATH" run_jar="${live_jars[0]}" run_fixtures="$LIVE_RUNTIME_DIR"
fi
: >"$private_dir/backend.log"

start_backend() {
(
  cd "$run_path"
  export SPRING_PROFILES_ACTIVE=local,local-e2e SERVER_ADDRESS=127.0.0.1 SERVER_PORT=8080
  export LOCAL_DB_HOST=127.0.0.1 LOCAL_DB_NAME="$E2E_DB_NAME"
  export LOCAL_DB_USERNAME="$POSTGRES_USER" LOCAL_DB_PASSWORD="$POSTGRES_PASSWORD"
  export REDIS_HOST=127.0.0.1 FRONTEND_BASE_URL="http://localhost:$E2E_PORT"
  export KAKAO_REDIRECT_URI_LOCAL="$FRONTEND_BASE_URL/api/auth/kakao/callback"
  export SAIRO_INTEGRATIONS_KAKAO_OAUTH=stub
  export SAIRO_BOOTSTRAP_OPERATOR_ENABLED="$run_bootstrap"
  export SAIRO_BOOTSTRAP_OPERATOR_EMAIL=bootstrap@launch-e2e.example.invalid
  export SAIRO_BOOTSTRAP_OPERATOR_INVITATION_FILE="$E2E_BOOTSTRAP_INVITATION_FILE"
  export SAIRO_BILLING_CHARGING_STARTED=false
  if [[ "${E2E_STANDARD_RETURN:-0}" == 1 ]]; then
    export SAIRO_EXPORT_STANDARD_WORKBOOKS_ENABLED=true
    if [[ "${E2E_EXTENDED_RETURN:-0}" == 1 ]]; then
      export SAIRO_MIGRATION_NEW_FIELDS_ENABLED=true
    fi
  fi
  if [[ "${E2E_IMPORT_PARTS:-0}" == 1 ]]; then
    export SAIRO_MIGRATION_SESSIONS_ENABLED=true SAIRO_IMPORT_LARGE_UPLOAD_ENABLED=true SAIRO_IMPORT_XLS_CHUNKS_ENABLED=false
    [[ "$E2E_IMPORT_PARTS_XLS" == 1 ]] && export SAIRO_IMPORT_XLS_CHUNKS_ENABLED=true
    export SAIRO_IMPORT_LARGE_UPLOAD_MAX_BYTES="$E2E_IMPORT_MAX_BYTES" SAIRO_MIGRATION_PREVIEW_SLOTS=1
    if [[ "${parts_off:-0}" == 1 ]]; then
      export SAIRO_MIGRATION_SESSIONS_ENABLED=false SAIRO_IMPORT_LARGE_UPLOAD_ENABLED=false
    fi
  fi
  if [[ "${E2E_VERIFY_DOCUMENT_PARTS:-0}" == 1 ]]; then
    export SAIRO_DOCUMENT_PART_UPLOAD_ENABLED=true
  fi
  if [[ -n "${E2E_PAID_MONTHS:-}" ]]; then
    # Synthetic public identifier for the stub's readiness check only. No SDK calls.
    export TOSS_CLIENT_KEY=test_ck_synthetic_stub_only
    export SAIRO_BILLING_LAUNCH_PAID_PROMOTION_PROGRAM=SYNTHETIC_PURCHASE
    export SAIRO_BILLING_LAUNCH_PAID_PROMOTION_ENABLED=true
    export SAIRO_BILLING_LAUNCH_PAID_PROMOTION_STATEMENT_VERSION=V2
    export SAIRO_BILLING_REFUND_SUBSCRIPTION_END_ENABLED=true
  fi
  if [[ "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 || "${E2E_VERIFY_WEB_SWAP:-0}" == 1 ]]; then
    # Production runs the scheduled payment job by default, the local profile does not. Both servers need it here.
    export SAIRO_BATCH_ENABLED=true
  fi
  if [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ]]; then
    export SAIRO_BILLING_WITHDRAWAL_ORIGINALS_ENABLED=true
    export SAIRO_BILLING_WITHDRAWAL_ORIGINALS_SYNTHETIC_SCHEDULES=true
  fi
  if [[ "$wall_clock_fixture" == 1 ]]; then
    export SAIRO_BILLING_LEGACY_PURCHASE_ENABLED=false
  fi
  export SAIRO_BILLING_LAUNCH_OFFER_PUBLISHED=true SAIRO_BILLING_LAUNCH_PROMOTION_ENABLED=true
  export SAIRO_BILLING_FLAT_RATE_QUOTE_ACCEPTANCE_ENABLED=true
  if [[ "${E2E_PAID_MONTHS:-}" == regular ]]; then
    export SAIRO_BILLING_FLAT_RATE_QUOTE_ACCEPTANCE_ENABLED=false
  fi
  export SAIRO_BILLING_LAUNCH_TRIAL_ENTITLEMENT_ENABLED=true
  export SAIRO_BILLING_LAUNCH_PROMOTION_SERVICE_AVAILABLE_AT='2026-12-07T01:00:00Z'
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
  exec setsid java -Dloader.path="$run_fixtures" -cp "$run_jar" \
    org.springframework.boot.loader.launch.PropertiesLauncher
) >>"$private_dir/backend.log" 2>&1 &
backend_pid=$!
}
start_backend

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

# V124의 링크 4개 행은 설치 시각에 생성된다. 일회용 DB에서만 같은 시차를 적용해
# 12월 회귀 시계로 읽을 수 있게 한다. 고지 본문과 버전, 해시, 다른 정책은 바꾸지 않는다.
# 맞추지 않으면 시행 중인 필수 동의가 없어 비회원 링크의 저장이 모두 500이 된다. 운영은 실제 시계라 해당하지 않는다.
align_guest_terms=${E2E_PRIVACY_RESTRICTION:-0}
if [[ "$wall_clock_fixture" == 0 ]] \
  && [[ "$(sql -Atc "SELECT count(*) FROM flyway_schema_history WHERE version = '124' AND success")" == 1 ]]; then
  align_guest_terms=1
fi
if [[ "$align_guest_terms" == 1 ]]; then
  [[ "$E2E_DB_CONTAINER" == sairo-launch-postgres && "$E2E_DB_NAME" == sairo_launch_e2e ]]
  [[ "$wall_clock_fixture" == 0 && "$E2E_CLOCK_OFFSET_MS" =~ ^-?[0-9]+$ ]]
  sql -v delta_ms="$E2E_CLOCK_OFFSET_MS" <<'SQL'
BEGIN;
CREATE TEMP TABLE fixture_clock ON COMMIT DROP AS
  SELECT CURRENT_TIMESTAMP + (:'delta_ms')::bigint * interval '1 millisecond' AS trial_time;
DO $fixture$
DECLARE
  available integer;
  changed integer;
BEGIN
  IF current_database() <> 'sairo_launch_e2e'
      OR EXISTS (SELECT FROM office)
      OR NOT EXISTS (SELECT FROM flyway_schema_history WHERE version = '124' AND success) THEN
    RAISE EXCEPTION 'Disposable empty migrated trial DB expected';
  END IF;
  SELECT count(*) INTO available FROM terms_catalog
    WHERE (terms_code,terms_version) IN (
      ('GUEST_LINK_NOTICE_APPROVER','1.1'), ('GUEST_LINK_NOTICE_CUSTOMER','1.1'),
      ('GUEST_LINK_CONSENT_CUSTOMER','1.0'), ('GUEST_LINK_CONSENT_APPROVER','1.0'))
      AND effective_at <= (SELECT trial_time FROM fixture_clock);
  RAISE NOTICE 'Guest link catalog in force before fixture clock alignment: %/4',available;
  IF available = 0 THEN
    UPDATE terms_catalog SET effective_at = effective_at + ((SELECT trial_time FROM fixture_clock) - CURRENT_TIMESTAMP)
    WHERE (terms_code, terms_version) IN (
      ('GUEST_LINK_NOTICE_APPROVER','1.1'), ('GUEST_LINK_NOTICE_CUSTOMER','1.1'),
      ('GUEST_LINK_CONSENT_CUSTOMER','1.0'), ('GUEST_LINK_CONSENT_APPROVER','1.0'))
      AND effective_at BETWEEN CURRENT_TIMESTAMP - interval '30 minutes' AND CURRENT_TIMESTAMP;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 4 THEN RAISE EXCEPTION 'Incomplete disposable guest fixture'; END IF;
  ELSIF available <> 4 THEN
    RAISE EXCEPTION 'Mixed guest catalog versions';
  END IF;
END $fixture$;
COMMIT;
SQL
fi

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
if [[ "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 || "${E2E_VERIFY_WEB_SWAP:-0}" == 1 ]]; then
  # With the scheduled job on, the seeded December trial events would start and give every new office a free trial,
  # which hides the paid promotion. They are outside this rehearsal, so end them before any office exists.
  sql -c "UPDATE trial_event SET status = 'ENDED' WHERE status IN ('SCHEDULED', 'ACTIVE')"
  [[ "$(sql -c "SELECT count(*) FROM subscription WHERE trial_event_id IS NOT NULL")" == 0 ]]
fi
echo 'Disposable DB has Flyway V53 and the synthetic launch catalog.'

# Playwright holds a local connection across operator pauses. Do not replay a write on reset.
setsid npm run start -- --hostname 127.0.0.1 --port "$E2E_PORT" --keepAliveTimeout 65000 >"$private_dir/frontend.log" 2>&1 &
frontend_pid=$!
if ! wait_for_http "http://127.0.0.1:$E2E_PORT/coming-soon" "$frontend_pid" 30; then
  echo 'The production FE build did not start on loopback.' >&2
  exit 1
fi
curl --fail --silent --show-error --max-time 5 "http://127.0.0.1:$E2E_PORT/api/public/launch-offer" \
  | jq -e '.published == true and .purchaseEnabled == false and (.plans | length == 3)' >/dev/null
echo 'FE proxy serves the pinned BE launch offer. Live purchase is disabled.'
# Exercise reuse across the former idle boundary on a public, read-only loopback page.
python3 - "$E2E_PORT" <<'PYIDLE'
import http.client, sys, time
conn = http.client.HTTPConnection("127.0.0.1", int(sys.argv[1]), timeout=10)
try:
    for index in range(2):
        conn.request("GET", "/coming-soon")
        response = conn.getresponse()
        response.read()
        if not 200 <= response.status < 400 or conn.sock is None:
            sys.exit("Loopback page failed or closed its connection.")
        if index == 0:
            first = conn.sock
            time.sleep(7)
        elif conn.sock is not first:
            sys.exit("Loopback socket unexpectedly replaced.")
finally:
    conn.close()
print("Loopback HTTP connection reused after idle.")
PYIDLE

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
      | map(select(test("^\\s*(Locator:|- waiting for|- element (is|was) |[A-Za-z]*Error:)")) | .[0:200])
      | reduce .[] as $line ([]; if index([$line]) then . else . + [$line] end) | .[0:4];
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

# Serve either the web now in production or the next one in front of the same backend and database.
serve_requested_webs() {
  local pid="$frontend_pid" order=1 web dir
  while :; do
    if [[ ! -f "$E2E_SWAP_DIR/$order.want" ]]; then sleep 0.3; continue; fi
    web=$(<"$E2E_SWAP_DIR/$order.want")
    case "$web" in
      live) dir="$LIVE_WEB_PATH" ;;
      next) dir="$next_web_path" ;;
      *) touch "$E2E_SWAP_DIR/$order.failed"; return ;;
    esac
    kill -- "-$pid" 2>/dev/null || true
    for _ in {1..60}; do
      curl --silent --max-time 2 "http://127.0.0.1:$E2E_PORT/coming-soon" >/dev/null || break
      sleep 0.5
    done
    cd "$dir"
    setsid npm run start -- --hostname 127.0.0.1 --port "$E2E_PORT" --keepAliveTimeout 65000 \
      >>"$private_dir/frontend.log" 2>&1 &
    pid=$!
    echo "$pid" >"$E2E_SWAP_DIR/web.pid"
    if wait_for_http "http://127.0.0.1:$E2E_PORT/coming-soon" "$pid" 30; then
      git rev-parse HEAD >"$E2E_SWAP_DIR/$order.tmp"
      mv "$E2E_SWAP_DIR/$order.tmp" "$E2E_SWAP_DIR/$order.done"
    else
      touch "$E2E_SWAP_DIR/$order.failed"
      return
    fi
    order=$((order + 1))
  done
}

# Replace only the server. The web, database and sessions stay as they are.
serve_requested_servers() {
  local order=1 server
  run_bootstrap=false
  while :; do
    if [[ ! -f "$E2E_SWAP_DIR/$order.want" ]]; then sleep 0.3; continue; fi
    server=$(<"$E2E_SWAP_DIR/$order.want")
    case "$server" in
      live) run_path="$LIVE_BE_PATH" run_jar="${live_jars[0]}" run_fixtures="$LIVE_RUNTIME_DIR" ;;
      next) run_path="$backend_path" run_jar="${boot_jars[0]}" run_fixtures="$E2E_RUNTIME_DIR" ;;
      *) touch "$E2E_SWAP_DIR/$order.failed"; return ;;
    esac
    kill -- "-$backend_pid" 2>/dev/null || true
    for _ in {1..120}; do
      kill -0 "$backend_pid" 2>/dev/null || break
      sleep 0.5
    done
    if kill -0 "$backend_pid" 2>/dev/null; then touch "$E2E_SWAP_DIR/$order.failed"; return; fi
    sql -F $'\t' -c "SELECT a.pg_order_id, a.result, i.amount, coalesce(a.pg_transaction_id, '')
      FROM billing_charge_attempt a JOIN billing_invoice i ON i.id = a.invoice_id" >"$E2E_SWAP_DIR/orders.tsv"
    start_backend
    echo "$backend_pid" >"$E2E_SWAP_DIR/server.pid"
    if wait_for_http "$E2E_API_ORIGIN/actuator/health" "$backend_pid" 120; then
      git -C "$run_path" rev-parse HEAD >"$E2E_SWAP_DIR/$order.tmp"
      mv "$E2E_SWAP_DIR/$order.tmp" "$E2E_SWAP_DIR/$order.done"
    else
      report_backend_start_failure
      touch "$E2E_SWAP_DIR/$order.failed"
      return
    fi
    order=$((order + 1))
  done
}

if [[ "${E2E_VERIFY_SERVER_SWAP:-0}" == 1 ]]; then
  serve_requested_servers &
  swap_pid=$!
  run_browser_specs e2e-real/web-swap.spec.ts
  jq -e '.stats | .expected == 1 and .unexpected == 0 and .flaky == 0 and .skipped == 0' \
    "$private_dir/playwright.json" >/dev/null
  # Four starts: the production server, the new one, the returned one and the new one again.
  [[ "$(grep -cx 'SAIRO_SYNTHETIC_GATEWAY_VERIFIED' "$private_dir/backend.log")" == 4 ]]
  grep -Ex 'SAIRO_SYNTHETIC_ORDERS_RESTORED [0-9]+' "$private_dir/backend.log"
  [[ "$(sql -c "SELECT
    (SELECT count(*) FROM billing_invoice) = 6 AND
    (SELECT count(*) FROM billing_charge_attempt) = 7 AND
    (SELECT count(DISTINCT office_id) FROM billing_invoice) = 6 AND
    NOT EXISTS (SELECT FROM billing_charge_attempt WHERE pg_environment IS DISTINCT FROM 'TEST') AND
    (SELECT count(*) FROM billing_charge_attempt WHERE result = 'SUCCESS') = 5 AND
    (SELECT count(*) FROM billing_charge_attempt
      WHERE result = 'FAILED' AND failure_reason = 'CLOSED_BY_ORDER_INQUIRY') = 1 AND
    (SELECT array_agg(i.amount || '/' || coalesce(b.free_months::text, 'none') ORDER BY i.amount)
       FROM billing_invoice i
       LEFT JOIN billing_launch_paid_promotion_benefit b
         ON b.first_invoice_id = i.id AND b.office_id = i.office_id
      WHERE i.status = 'PAID')
      = ARRAY['19500/3', '29500/3', '29500/3', '39500/3', '39500/3'];")" == t ]]
  echo 'Server swap reconciled: five paid first invoices, one unresolved approval, one confirmed failure, seven attempts, all synthetic.'
  exit 0
fi

if [[ "${E2E_VERIFY_WEB_SWAP:-0}" == 1 ]]; then
  grep -qx 'SAIRO_SYNTHETIC_GATEWAY_VERIFIED' "$private_dir/backend.log"
  next_web_path=$PWD
  serve_requested_webs &
  swap_pid=$!
  run_browser_specs e2e-real/web-swap.spec.ts
  jq -e '.stats | .expected == 1 and .unexpected == 0 and .flaky == 0 and .skipped == 0' \
    "$private_dir/playwright.json" >/dev/null
  if [[ "$LAUNCH_BE_REF" == c5d3b4d84199eb1ed2e3afc37f32a50d40fecb22 ]]; then
    # The server now in production: three free months only, and only the web is swapped and returned.
    [[ "$(sql -c "SELECT
      (SELECT count(*) FROM billing_invoice) = 5 AND
      (SELECT count(*) FROM billing_charge_attempt) = 5 AND
      (SELECT count(DISTINCT office_id) FROM billing_invoice) = 5 AND
      NOT EXISTS (SELECT FROM billing_charge_attempt WHERE pg_environment IS DISTINCT FROM 'TEST') AND
      (SELECT count(*) FROM billing_charge_attempt WHERE result = 'SUCCESS') = 4 AND
      (SELECT array_agg(i.amount || '/' || coalesce(b.free_months::text, 'none') ORDER BY i.amount)
         FROM billing_invoice i
         LEFT JOIN billing_launch_paid_promotion_benefit b
           ON b.first_invoice_id = i.id AND b.office_id = i.office_id
        WHERE i.status = 'PAID')
        = ARRAY['19500/3', '29500/3', '29500/3', '39500/3'];")" == t ]]
    echo 'Web swap on the production server reconciled: four paid first invoices, one unresolved approval, five attempts, all synthetic.'
    exit 0
  fi
  [[ "$(sql -c "SELECT
    (SELECT count(*) FROM billing_invoice) = 6 AND
    (SELECT count(*) FROM billing_charge_attempt) = 6 AND
    (SELECT count(DISTINCT office_id) FROM billing_invoice) = 6 AND
    NOT EXISTS (SELECT FROM billing_charge_attempt WHERE pg_environment IS DISTINCT FROM 'TEST') AND
    (SELECT count(*) FROM billing_invoice WHERE status = 'PAID') = 5 AND
    (SELECT count(*) FROM billing_charge_attempt WHERE result = 'SUCCESS') = 5 AND
    (SELECT array_agg(i.amount || '/' || coalesce(b.free_months::text, 'none') ORDER BY i.amount, b.free_months)
       FROM billing_invoice i
       LEFT JOIN billing_launch_paid_promotion_benefit b
         ON b.first_invoice_id = i.id AND b.office_id = i.office_id
      WHERE i.status = 'PAID')
      = ARRAY['19500/3', '29500/1', '29500/3', '39500/1', '59000/none'];")" == t ]]
  echo 'Web swap reconciled: five paid first invoices, one unresolved approval, six attempts, all synthetic.'
  exit 0
fi

# Only the additional step may select this suite. The default job already proved no charges.
if [[ -n "${E2E_PAID_MONTHS:-}" ]]; then
  grep -qx 'SAIRO_SYNTHETIC_GATEWAY_VERIFIED' "$private_dir/backend.log"
  run_browser_specs e2e-real/paid-promotion.spec.ts
  jq -e '.stats | .expected == 1 and .unexpected == 0 and .flaky == 0 and .skipped == 0' \
    "$private_dir/playwright.json" >/dev/null
  if [[ "${E2E_LATE_APPROVAL:-0}" == 1 ]]; then
    [[ "$(sql -c "SELECT
      (SELECT count(*) FROM billing_invoice) = 2 AND
      (SELECT count(*) FROM billing_charge_attempt) = 2 AND
      NOT EXISTS (SELECT FROM billing_charge_attempt WHERE pg_environment IS DISTINCT FROM 'TEST') AND
      (SELECT count(*) FROM billing_invoice i JOIN billing_charge_attempt a ON a.invoice_id=i.id
        WHERE i.status='PAID' AND a.result='SUCCESS') = 2 AND
      (SELECT count(*) FROM refund_request) = 1 AND
      EXISTS (SELECT FROM refund_request r JOIN billing_invoice i ON i.id=r.invoice_id
        WHERE r.status='RECEIVED' AND r.reason_code='LATE_APPROVAL' AND r.pg_refund_id IS NULL
          AND r.refund_amount=$monthly_won AND i.amount=$monthly_won) AND
      EXISTS (SELECT FROM subscription WHERE status='ENDED');")" == t ]]
    [[ -f "$E2E_CYCLE_DIR/verified" && ! -f "$E2E_CYCLE_DIR/failed" ]]
    echo 'Late approval after cancellation reconciled: subscription stays ended, one full refund request received.'
    exit 0
  fi
  if [[ "${E2E_VERIFY_RENEWAL:-0}" == 1 ]]; then
    [[ "$(sql -c "SELECT
      (SELECT count(*) FROM billing_invoice) = 2 AND
      (SELECT count(*) FROM billing_charge_attempt) = 3 AND
      NOT EXISTS (SELECT FROM billing_charge_attempt WHERE pg_environment IS DISTINCT FROM 'TEST') AND
      (SELECT count(*) FROM billing_launch_paid_promotion_claim) = 1 AND
      (SELECT count(*) FROM billing_launch_paid_promotion_benefit) = 1 AND
      EXISTS (SELECT FROM billing_invoice i JOIN billing_charge_attempt a ON a.invoice_id=i.id
        JOIN billing_launch_paid_promotion_benefit b ON b.first_invoice_id=i.id AND b.office_id=i.office_id
        WHERE i.status='PAID' AND i.amount=$first_won AND a.result='SUCCESS' AND b.free_months=$E2E_PAID_MONTHS) AND
      EXISTS (SELECT FROM billing_invoice i JOIN billing_charge_attempt a ON a.invoice_id=i.id
        JOIN billing_launch_paid_promotion_benefit b ON b.office_id=i.office_id AND b.first_invoice_id<>i.id
        WHERE i.status='PAID' AND i.amount=$monthly_won
        GROUP BY i.id HAVING count(*)=2 AND count(*) FILTER (WHERE a.result='SUCCESS')=1
          AND count(*) FILTER (WHERE a.result='FAILED')=1);")" == t ]]
    [[ -f "$E2E_CYCLE_DIR/verified" && ! -f "$E2E_CYCLE_DIR/failed" ]]
    echo 'Synthetic renewal reconciled with one failed attempt and one success on one invoice.'
    exit 0
  fi
  if [[ "$E2E_PAID_MONTHS" == regular && "$LAUNCH_BE_REF" == c5d3b4d84199eb1ed2e3afc37f32a50d40fecb22 ]]; then
    # The server now in production does not sell the regular first payment. Nothing may be charged.
    [[ "$(sql -c "SELECT NOT EXISTS (SELECT FROM billing_invoice)
      AND NOT EXISTS (SELECT FROM billing_charge_attempt);")" == t ]]
    echo 'Production server keeps the regular purchase closed: no invoice and no attempt.'
    exit 0
  fi
  if [[ "$E2E_PAID_MONTHS" == 1 && "$LAUNCH_BE_REF" == c5d3b4d84199eb1ed2e3afc37f32a50d40fecb22 ]]; then
    # The server now in production only sells three free months. A one-month policy must stop before any contract.
    [[ "$(sql -c "SELECT NOT EXISTS (SELECT FROM billing_invoice)
      AND NOT EXISTS (SELECT FROM billing_charge_attempt)
      AND NOT EXISTS (SELECT FROM billing_launch_paid_promotion_claim)
      AND NOT EXISTS (SELECT FROM billing_launch_paid_promotion_benefit);")" == t ]]
    echo 'Production server refuses one free month: no claim, no benefit, no invoice and no attempt.'
    exit 0
  fi
  if [[ "$E2E_PAID_MONTHS" == regular ]]; then
    [[ "$(sql -c "SELECT
      (SELECT count(*) FROM billing_invoice) = 1 AND
      (SELECT count(*) FROM billing_charge_attempt) = 1 AND
      NOT EXISTS (SELECT FROM billing_launch_trial_entitlement) AND
      NOT EXISTS (SELECT FROM billing_launch_paid_promotion_claim) AND
      NOT EXISTS (SELECT FROM billing_launch_paid_promotion_benefit) AND
      EXISTS (SELECT FROM billing_invoice i JOIN billing_charge_attempt a ON a.invoice_id=i.id
        JOIN billing_launch_promotion_enrollment e ON e.office_id=i.office_id
        JOIN billing_flat_rate_contract c ON c.office_id=i.office_id AND c.kind='GENERAL_FIRST_PAID'
        JOIN billing_flat_rate_paid_consent p ON p.contract_id=c.id AND p.office_id=i.office_id
          AND p.subscription_id=i.subscription_id AND p.purchase_consent_id=i.purchase_consent_id
        JOIN billing_general_flat_rate_evidence ce ON ce.contract_id=c.id AND ce.office_id=i.office_id
          AND ce.subscription_id=i.subscription_id AND ce.paid_consent_id IS NULL
        JOIN billing_general_flat_rate_evidence pe ON pe.contract_id=c.id AND pe.office_id=i.office_id
          AND pe.subscription_id=i.subscription_id AND pe.paid_consent_id=p.id
        WHERE ce.statement_version='FLAT_RATE_CONTRACT_V2' AND ce.amount_limit=i.amount
          AND pe.statement_version='FLAT_RATE_PAID_CONVERSION_V2' AND pe.amount_limit=i.amount
          AND i.status='PAID' AND i.amount=$monthly_won AND a.result='SUCCESS' AND a.pg_environment='TEST'
          AND e.status='INELIGIBLE' AND e.offer='NONE');")" == t ]]
    echo 'Synthetic regular purchase reconciled with one invoice and one attempt, no trial or benefit.'
    exit 0
  fi
  [[ "$(sql -c "SET TIME ZONE 'Asia/Seoul'; SELECT
    (SELECT count(*) FROM billing_invoice) = 1 AND
    (SELECT count(*) FROM billing_charge_attempt) = 1 AND
    (SELECT count(*) FROM billing_launch_paid_promotion_claim) = 1 AND
    (SELECT count(*) FROM billing_launch_paid_promotion_benefit) = 1 AND
    EXISTS (SELECT FROM billing_launch_paid_promotion_benefit b
      JOIN billing_invoice i ON i.id=b.first_invoice_id AND i.office_id=b.office_id
      JOIN billing_charge_attempt a ON a.invoice_id=i.id
      JOIN billing_launch_paid_promotion_claim c ON c.contract_id=b.contract_id AND c.office_id=b.office_id
      WHERE a.result='SUCCESS' AND a.pg_environment='TEST' AND c.program_code='SYNTHETIC_PURCHASE'
        AND i.status='PAID' AND i.amount=$first_won AND b.first_payment_amount_won=i.amount
        AND b.normal_monthly_amount_won=$monthly_won AND b.free_months=$E2E_PAID_MONTHS
        AND b.paid_period_ends_at = b.paid_period_starts_at + interval '1 month'
        AND b.free_period_ends_at = b.paid_period_starts_at + make_interval(months => 1+$E2E_PAID_MONTHS));")" == t ]]
  echo 'Synthetic purchase reconciled with one invoice, one attempt, one claim and one benefit.'
  exit 0
fi

status=0
if [[ "${E2E_VERIFY_PUBLIC_ENTRY:-0}" == 1 ]]; then
  # 가입만 보는 공개 여정은 no-SMS에서 먼저 실행한다. 기본 PR CI는 기존 0원 가입·사무소·결제 여정을 독립 실행한다.
  run_browser_specs e2e-real/journeys-signup.spec.ts e2e-real/public-pages.spec.ts \
    e2e-real/mobile-public-link-error.spec.ts || status=$?
fi
public_entry_status=$status
status=0
run_browser_specs e2e-real/launch-trial.spec.ts || status=$?
baseline_status=$status
if ((status == 0 && public_entry_status != 0)); then
  status=$public_entry_status
fi
if ((baseline_status == 0)) && [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/journeys-work.spec.ts e2e-real/journeys-roles.spec.ts \
    e2e-real/property-slice.spec.ts e2e-real/record-lifecycle.spec.ts \
    e2e-real/daily-handoffs.spec.ts e2e-real/save-safety.spec.ts \
    e2e-real/visit-links.spec.ts e2e-real/installed-app.spec.ts || status=$?
  if [[ "$E2E_AGENT_IMPORT_DEFAULT" == 1 ]]; then
    jq -e '[.. | objects | .stdout[]?.text? | strings | select(startswith("SAIRO-EVIDENCE STAFF three uploads,"))] | length == 1' \
      "$private_dir/playwright.json" >/dev/null || { echo 'Missing isolated staff verification.' >&2; exit 1; }
  fi
  if [[ "${E2E_VERIFY_PHOTO_PARTS:-0}" == 1 ]]; then
    jq -e '[.. | objects | .stdout[]?.text? | strings | select(startswith("SAIRO-EVIDENCE PHOTO-PARTS "))] | length == 1' \
      "$private_dir/playwright.json" >/dev/null || { echo 'Missing isolated photo verification.' >&2; exit 1; }
    document_evidence='DOCUMENT-LIMIT refused'
    [[ "${E2E_VERIFY_DOCUMENT_PARTS:-0}" == 1 ]] && document_evidence='DOCUMENT-PARTS parts=3'
    jq -e --arg line "SAIRO-EVIDENCE $document_evidence" \
      '[.. | objects | .stdout[]?.text? | strings | select(startswith($line))] | length == 1' \
      "$private_dir/playwright.json" >/dev/null || { echo 'Missing isolated document verification.' >&2; exit 1; }
  fi
  if [[ "${E2E_STANDARD_RETURN:-0}" == 1 ]]; then
    jq -e '[.. | objects | .stdout[]?.text? | strings | select(startswith("SAIRO-EVIDENCE RETURN "))] | length == 1' \
      "$private_dir/playwright.json" >/dev/null || { echo 'Missing isolated return verification.' >&2; exit 1; }
  fi
  if [[ "${E2E_EXTENDED_RETURN:-0}" == 1 ]]; then
    [[ -s "$E2E_RETURN_DIR/parts.json" ]]
    E2E_RETURN_ROUNDTRIP=1 E2E_VERIFY_MIGRATION_PRESERVE=1 run_browser_specs e2e-real/migration-flow.spec.ts -g '회수본 V2 빈 사무소'
    jq -e '.stats.expected == 1 and .stats.unexpected == 0 and .stats.flaky == 0 and .stats.skipped == 0' "$private_dir/playwright.json" >/dev/null
  fi
  run_browser_specs e2e-real/ops-legal-withdrawal-originals.spec.ts || status=$?
  # 합성 방문·알림을 넣고 지우므로 업무 여정의 맨 끝에 돌린다.
  run_browser_specs e2e-real/home-visit-limit.spec.ts || status=$?
fi
if ((baseline_status == 0)) && [[ "${E2E_IMPORT_PARTS:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" && -s "$E2E_PARTS_XLS" ]] || exit 1
  [[ "$(git -C "$LIVE_WEB_PATH" rev-parse HEAD)" == "$LIVE_WEB_REF" ]]
  export E2E_PARTS_STATE="$private_dir/parts-state.json"
  next_web_path=$PWD
  put_web() {
    kill -- "-$frontend_pid" 2>/dev/null || true
    for _ in {1..60}; do
      curl --silent --max-time 2 "http://127.0.0.1:$E2E_PORT/coming-soon" >/dev/null || break
      sleep 0.5
    done
    pushd "$1" >/dev/null
    setsid npm run start -- --hostname 127.0.0.1 --port "$E2E_PORT" --keepAliveTimeout 65000 \
      >>"$private_dir/frontend.log" 2>&1 &
    frontend_pid=$!
    popd >/dev/null
    wait_for_http "http://127.0.0.1:$E2E_PORT/coming-soon" "$frontend_pid" 30
  }
  put_server() {
    parts_off=$1 run_bootstrap=false
    kill -- "-$backend_pid" 2>/dev/null || true
    for _ in {1..120}; do kill -0 "$backend_pid" 2>/dev/null || break; sleep 0.5; done
    if kill -0 "$backend_pid" 2>/dev/null; then return 1; fi
    [[ -s "$E2E_STORAGE_FILE" ]] || { echo 'The stored files were not kept.' >&2; return 1; }
    start_backend
    wait_for_http "$E2E_API_ORIGIN/actuator/health" "$backend_pid" 120 || { report_backend_start_failure; return 1; }
    grep -o 'SAIRO_SYNTHETIC_STORAGE_RESTORED [0-9]*' "$private_dir/backend.log" | tail -1
  }
  parts_phase() {
    E2E_PARTS_PHASE=$1 run_browser_specs e2e-real/migration-parts-off.spec.ts || { echo "Phase $1 failed." >&2; exit 1; }
    jq -e '.stats | .expected == 1 and .unexpected == 0 and .flaky == 0 and .skipped == 0' "$private_dir/playwright.json" >/dev/null || exit 1
    echo "Parts phase $1 passed."
  }
  run_browser_specs e2e-real/migration-parts.spec.ts -g 'csv 원본 자동 분할' || exit 1
  parts_phase prepare
  put_web "$LIVE_WEB_PATH"; parts_phase live-on
  put_server 1; parts_phase live-off
  put_web "$next_web_path"; parts_phase next-off
  put_server 0; parts_phase next-on
  echo 'Large import switched off and on again behind both webs.'
fi
# 미연결 열 보존 시험은 합성 매물 1건만 넣고 확인한다. 동의 철회 시험보다 먼저 돌려 동의 상태가 유지되게 한다.
if ((baseline_status == 0)) && [[ "${E2E_VERIFY_MIGRATION_PRESERVE:-0}" == 1 ]]; then
  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo 'The disposable trial offices were not prepared.' >&2; exit 1; }
  run_browser_specs e2e-real/migration-preserve.spec.ts || status=$?
    # 사무소 B의 이전 실행은 표준 두 시트를 포함해 기본 6회이며 재업로드용 100열 파일 시험을 선택하면 2회를 더 쓴다.
  run_browser_specs e2e-real/migration-flow.spec.ts || status=$?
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
if ((status == 0)) && [[ "${E2E_BROWSER_SCALE:-0}" == 1 ]]; then
  [[ "${E2E_BROWSER_SCALE_ROWS:-}" =~ ^[0-9]{5,7}$ ]] && ((E2E_BROWSER_SCALE_ROWS >= 30000)) \
    || { echo 'browser_scale_rows must be at least 30000.' >&2; exit 1; }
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
if [[ "$wall_clock_fixture" == 1 ]]; then
  expected_entitlements='= 0'
else
  expected_entitlements='> 0'
fi
expected_withdrawal_fixtures=0
if [[ "${E2E_VERIFY_WORK_JOURNEYS:-0}" == 1 ]]; then
  expected_withdrawal_fixtures=1
fi
[[ "$(sql -c "SELECT (SELECT count(*) FROM billing_launch_trial_entitlement) $expected_entitlements AND
  (SELECT count(*) FROM billing_launch_trial_entitlement) =
    (SELECT count(*) FROM promotion_period WHERE charged_amount = 0) AND
  NOT EXISTS (SELECT FROM billing_invoice WHERE price_version <> 'WITHDRAWAL-BROWSER-FIXTURE') AND
  (SELECT count(*) FROM billing_invoice WHERE price_version = 'WITHDRAWAL-BROWSER-FIXTURE' AND invoice_kind = 'ONE_TIME') =
    $expected_withdrawal_fixtures AND
  (SELECT count(*) FROM billing_invoice WHERE price_version = 'WITHDRAWAL-BROWSER-FIXTURE') =
    $expected_withdrawal_fixtures AND
  NOT EXISTS (SELECT FROM billing_charge_attempt) AND
  (SELECT count(*) FROM ops_audit_log WHERE action_type = 'OPERATOR_DISPLAY_NAME_CHANGED') = 1;")" == t ]]
