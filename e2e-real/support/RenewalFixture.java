package com.sairo.be.e2e;

import com.sairo.be.domain.billing.service.BillingJobService;
import com.sairo.be.domain.billing.service.BillingChargeService;
import com.sairo.be.global.port.PaymentGateway;
import com.sairo.be.global.port.stub.StubPaymentGateway;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;

// Loaded only by the disposable fixture classpath. There is no HTTP or management endpoint.
@Configuration(proxyBeanMethods = false)
@Profile("local & local-e2e & !prod & !migrate")
class RenewalFixture {
  private static final AtomicLong offset = new AtomicLong();

  static final class MovingClock extends Clock {
    private final ZoneId zone;
    MovingClock(ZoneId zone) { this.zone = zone; }
    public ZoneId getZone() { return zone; }
    public Clock withZone(ZoneId requested) { return new MovingClock(requested); }
    public Instant instant() { return Instant.now().plusMillis(offset.get()); }
  }

  @Bean
  ApplicationListener<ApplicationReadyEvent> syntheticRenewal(
      PaymentGateway gateway, BillingJobService jobs, JdbcTemplate jdbc, Clock clock, BillingChargeService chargeService) {
    return event -> {
      if (gateway.getClass() != StubPaymentGateway.class || !(clock instanceof MovingClock)
          || !"sairo_launch_e2e".equals(jdbc.queryForObject("SELECT current_database()", String.class))
          || !"github-hosted".equals(System.getenv("RUNNER_ENVIRONMENT"))
          || !"workflow_dispatch".equals(System.getenv("GITHUB_EVENT_NAME"))
          || !"1".equals(System.getenv("E2E_VERIFY_RENEWAL"))) {
        throw new IllegalStateException("Disposable renewal setup required");
      }
      Path dir = Path.of(System.getenv("E2E_CYCLE_DIR"));
      StubPaymentGateway stub = (StubPaymentGateway) gateway;
      stub.respondWith(PaymentGateway.PaymentStatus.VERIFYING);
      Thread worker = new Thread(() -> {
        try {
          long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(8);
          await(dir, "settle", deadline);
          verifyCommands(stub, jdbc, 1);
          Long id = jdbc.queryForObject(
              "SELECT id FROM billing_invoice WHERE status='VERIFYING' AND paid_at IS NULL AND service_period_end IS NULL",
              Long.class);
          var seoul = ZoneId.of("Asia/Seoul");
          Instant approved = clock.instant().atZone(seoul).toLocalDate()
              .plusDays(1).atStartOfDay(seoul).toInstant().plusSeconds(10);
          Instant resolved = approved.plusSeconds(180);
          offset.set(resolved.toEpochMilli() - System.currentTimeMillis());
          stub.resolve(stub.charges().getFirst().orderId(), PaymentGateway.PaymentStatus.SUCCEEDED, approved);
          if (chargeService.reconcile(id).isEmpty() || chargeService.reconcile(id).isPresent()) {
            throw new IllegalStateException("Expected exactly one reconciliation");
          }
          Instant recorded = jdbc.queryForObject(
              "SELECT paid_at FROM billing_invoice WHERE id=? AND status='PAID'",
              (rs, row) -> rs.getTimestamp(1).toInstant(), id);
          if (!approved.equals(recorded)) {
            throw new IllegalStateException("First approval instant does not match the gateway");
          }
          verifyCommands(stub, jdbc, 1);
          stub.respondWith(PaymentGateway.PaymentStatus.SUCCEEDED);
          advance(dir, "settled", resolved.plusSeconds(1));
          await(dir, "before", deadline);
          Instant due = jdbc.queryForObject(
              "SELECT free_period_ends_at FROM billing_launch_paid_promotion_benefit",
              (r, i) -> r.getTimestamp(1).toInstant());
          if (due == null || stub.charges().size() != 1 || !due.isAfter(clock.instant())) {
            throw new IllegalStateException("Expected one completed purchase");
          }
          advance(dir, "window", due.minusSeconds(7 * 86400L));
          await(dir, "renew", deadline);
          offset.set(due.plusSeconds(30).toEpochMilli() - System.currentTimeMillis());
          stub.respondWith(PaymentGateway.PaymentStatus.FAILED);
          try {
            jobs.runRenewals(clock.instant());
          } finally {
            stub.respondWith(PaymentGateway.PaymentStatus.SUCCEEDED);
          }
          if (stub.charges().size() != 2) throw new IllegalStateException("Expected one renewal");
          verifyCommands(stub, jdbc, 2);
          advance(dir, "declined", due.plusSeconds(60));
          await(dir, "replayed", deadline);
          verifyCommands(stub, jdbc, 3);
          Files.createFile(dir.resolve("verified"));
        } catch (Exception ex) {
          System.err.println("Synthetic renewal fixture stopped: " + ex.getClass().getSimpleName());
          try { Files.createFile(dir.resolve("failed")); }
          catch (java.io.IOException ignored) { /* The test also enforces its own deadline. */ }
        }
      }, "synthetic-renewal");
      worker.setDaemon(true);
      worker.start();
    };
  }

  private static void verifyCommands(StubPaymentGateway stub, JdbcTemplate jdbc, int expected) {
    var charges = stub.charges();
    if (charges.size() != expected
        || charges.stream().map(PaymentGateway.ChargeCommand::orderId).distinct().count() != expected) {
      throw new IllegalStateException("Unexpected synthetic charge count");
    }
    for (var charge : charges) {
      Integer matches = jdbc.queryForObject(
          "SELECT count(*) FROM billing_charge_attempt a JOIN billing_invoice i ON i.id=a.invoice_id "
              + "WHERE a.pg_order_id=? AND a.pg_environment='TEST' AND i.amount=?",
          Integer.class, charge.orderId(), charge.amount());
      if (!Integer.valueOf(1).equals(matches)) {
        throw new IllegalStateException("Unmatched synthetic charge");
      }
    }
  }

  private static void await(Path dir, String phase, long deadline) throws Exception {
    while (!Files.isRegularFile(dir.resolve(phase))) {
      if (System.nanoTime() >= deadline) throw new java.util.concurrent.TimeoutException();
      Thread.sleep(100);
    }
  }

  private static void advance(Path dir, String stage, Instant target) throws Exception {
    offset.set(target.toEpochMilli() - System.currentTimeMillis());
    var temp = Files.writeString(dir.resolve(stage + ".tmp"), Long.toString(offset.get()));
    Files.move(temp, dir.resolve(stage), java.nio.file.StandardCopyOption.ATOMIC_MOVE);
  }
}
