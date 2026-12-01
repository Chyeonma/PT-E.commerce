package vn.ptecommerce.payment.infrastructure.persistence;

import static org.junit.jupiter.api.Assertions.*;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.time.Instant;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

abstract class PaymentStoreContract {
    PaymentStore first;
    PaymentStore second;
    String orderId;

    abstract PaymentStore[] stores() throws Exception;

    @BeforeEach void init() throws Exception {
        PaymentStore[] stores = stores();
        first = stores[0]; second = stores[1];
        // Replicas may initialize the same schema at the same time.
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(() -> { first.init(); return null; });
            var b = executor.submit(() -> { second.init(); return null; });
            a.get(); b.get();
        }
        orderId = "ord_test_" + UUID.randomUUID();
    }

    @AfterEach void close() throws Exception {
        if (first != null) first.close();
        if (second != null && first != second) second.close();
    }

    PaymentStore.NewPayment input(String suffix, String owner, long leaseMs, String hash) {
        return new PaymentStore.NewPayment(orderId + suffix, hash, "pay_" + UUID.randomUUID(),
                orderId, 300000, "VND", owner, leaseMs);
    }

    @Test void expiredAdmissionCreatesNoPaymentOrLedger() {
        var late = new PaymentStore.NewPayment(orderId + ":late", "hash", "pay_" + UUID.randomUUID(),
                orderId, 300000, "VND", "A", 10000, Instant.now().minusSeconds(1));
        var result = first.claimPayment(late);
        assertFalse(result.acquired());
        assertNull(result.payment());
        assertTrue(second.listByOrder(orderId).isEmpty());
        assertTrue(second.ledgerFor(orderId).isEmpty());
    }

    @Test void admittedPaymentCanResumeAndReplayAfterDeadline() throws Exception {
        var admitted = first.claimPayment(input(":pay", "A", 1, "hash"));
        Thread.sleep(30);
        var lateRetry = new PaymentStore.NewPayment(orderId + ":pay", "hash", "pay_unused",
                orderId, 300000, "VND", "B", 10000, Instant.now().minusSeconds(1));
        var resumed = second.claimPayment(lateRetry);
        assertTrue(resumed.acquired());
        assertEquals(admitted.payment().paymentId(), resumed.payment().paymentId());
        second.completeCharge(resumed.payment().paymentId(), true, null);
        var replay = first.claimPayment(lateRetry);
        assertFalse(replay.acquired());
        assertEquals(PaymentStatus.SUCCEEDED, replay.payment().status());
        assertEquals(1, first.ledgerFor(orderId).size());
    }

    @Test void concurrentReplicasClaimChargeAndRefundExactlyOnce() throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Callable<PaymentStore.ClaimResult>> requests = new ArrayList<>();
            for (int i = 0; i < 20; i++) {
                PaymentStore store = i % 2 == 0 ? first : second;
                String owner = "replica-" + (i % 2);
                requests.add(() -> store.claimPayment(input(":pay", owner, 60000, "same-request")));
            }
            var results = executor.invokeAll(requests);
            long acquired = 0;
            String paymentId = null;
            for (var result : results) {
                var begin = result.get();
                if (begin.acquired()) acquired++;
                if (paymentId == null) paymentId = begin.payment().paymentId();
                assertEquals(paymentId, begin.payment().paymentId());
            }
            assertEquals(1, acquired);
            String id = paymentId;
            var a = executor.submit(() -> first.completeCharge(id, true, null));
            var b = executor.submit(() -> second.completeCharge(id, true, null));
            assertEquals(PaymentStatus.SUCCEEDED, a.get().status());
            assertEquals(PaymentStatus.SUCCEEDED, b.get().status());
            assertEquals(1, first.ledgerFor(orderId).size());
            var r1 = executor.submit(() -> first.refund(id));
            var r2 = executor.submit(() -> second.refund(id));
            assertEquals(1, (r1.get().changed() ? 1 : 0) + (r2.get().changed() ? 1 : 0));
            assertEquals(List.of("charge", "refund"), second.ledgerFor(orderId).stream().map(PaymentStore.LedgerEntry::kind).toList());
            assertEquals(PaymentStatus.REFUNDED, second.get(id).status());
        }
    }

    @Test void expiredLeaseKeepsPaymentIdAndRejectsDifferentPayload() throws Exception {
        var a = first.claimPayment(input(":pay", "A", 1, "original"));
        Thread.sleep(30);
        assertFalse(second.claimPayment(input(":pay", "B", 10000, "changed")).acquired());
        var b = second.claimPayment(input(":pay", "B", 10000, "original"));
        assertTrue(b.acquired());
        assertEquals(a.payment().paymentId(), b.payment().paymentId());
        assertFalse(first.claimPayment(input(":pay", "A", 10000, "original")).acquired());
        first.completeCharge(a.payment().paymentId(), true, null);
        second.completeCharge(b.payment().paymentId(), true, null);
        assertEquals(1, first.ledgerFor(orderId).size());
    }

    @Test void declinedPaymentIsFinalAndCannotBeRefunded() throws Exception {
        var begin = first.claimPayment(input(":pay", "A", 60000, "hash"));
        var failed = first.completeCharge(begin.payment().paymentId(), false, "card_declined");
        assertEquals(PaymentStatus.FAILED, failed.status());
        assertEquals("card_declined", second.get(failed.paymentId()).failureCode());
        var refund = second.refund(failed.paymentId());
        assertFalse(refund.changed());
        assertEquals(PaymentStatus.FAILED, refund.payment().status());
        assertFalse(second.claimPayment(input(":pay", "B", 60000, "hash")).acquired());
        assertTrue(first.ledgerFor(orderId).isEmpty());
        assertEquals(1, first.listByOrder(orderId).size());
        assertNull(first.refund("missing").payment());
    }

    @Test void originalChargeResultSurvivesRefund() throws Exception {
        var claim = first.claimPayment(input(":pay", "A", 10000, "hash"));
        PaymentRecord charged = first.completeCharge(claim.payment().paymentId(), true, null);
        PaymentRecord original = charged.originalChargeResult();

        Thread.sleep(20);
        second.refund(charged.paymentId());
        PaymentRecord refunded = first.get(charged.paymentId());

        assertEquals(PaymentStatus.REFUNDED, refunded.status());
        assertTrue(refunded.updatedAt().isAfter(charged.updatedAt()));
        assertEquals(charged.completedAt(), refunded.completedAt());
        assertEquals(original, refunded.originalChargeResult());
        assertEquals(2, first.ledgerFor(orderId).size());
    }
}
