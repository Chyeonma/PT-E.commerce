package vn.ptecommerce.payment.infrastructure.persistence;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

/** One process only. Synchronization protects requests from different HTTP threads. */
public final class MemoryPaymentStore implements PaymentStore {
    private final Map<String, PaymentRecord> byKey = new LinkedHashMap<>();
    private final Map<String, PaymentRecord> byId = new LinkedHashMap<>();
    private final List<LedgerEntry> ledger = new ArrayList<>();

    @Override
    public synchronized ClaimResult claimPayment(NewPayment request) {
        Instant now = Instant.now();
        PaymentRecord existing = byKey.get(request.idempotencyKey());

        if (existing == null) {
            if (request.chargeBefore() != null && !now.isBefore(request.chargeBefore())) {
                return new ClaimResult(null, false);
            }
            PaymentRecord payment = new PaymentRecord(
                    request.paymentId(), request.idempotencyKey(), request.requestHash(),
                    request.orderId(), request.amount(), request.currency(), PaymentStatus.PROCESSING, null,
                    request.owner(), now.plusMillis(request.leaseMs()), now, now, null
            );
            save(payment);
            return new ClaimResult(payment, true);
        }

        boolean canTakeOver = existing.status() == PaymentStatus.PROCESSING
                && existing.leaseUntil().isBefore(now)
                && existing.requestHash().equals(request.requestHash());
        if (canTakeOver) {
            PaymentRecord payment = existing.withLease(request.owner(), now.plusMillis(request.leaseMs()), now);
            save(payment);
            return new ClaimResult(payment, true);
        }

        return new ClaimResult(existing, false);
    }

    @Override
    public synchronized PaymentRecord completeCharge(String paymentId, boolean succeeded, String failureCode) {
        PaymentRecord payment = byId.get(paymentId);
        if (payment == null) {
            throw new IllegalArgumentException("payment not found");
        }
        if (payment.status() != PaymentStatus.PROCESSING) {
            return payment;
        }

        Instant now = Instant.now();
        if (succeeded) {
            ledger.add(ledgerEntry(payment, "charge", now));
        }
        PaymentRecord completed = payment.completeCharge(succeeded, failureCode, now);
        save(completed);
        return completed;
    }

    @Override
    public synchronized RefundResult refund(String paymentId) {
        PaymentRecord payment = byId.get(paymentId);
        if (payment == null || payment.status() != PaymentStatus.SUCCEEDED) {
            return new RefundResult(payment, false);
        }

        Instant now = Instant.now();
        ledger.add(ledgerEntry(payment, "refund", now));
        PaymentRecord refunded = payment.refund(now);
        save(refunded);
        return new RefundResult(refunded, true);
    }

    @Override
    public synchronized PaymentRecord get(String paymentId) {
        return byId.get(paymentId);
    }

    @Override
    public synchronized List<PaymentRecord> listByOrder(String orderId) {
        return byId.values().stream()
                .filter(payment -> payment.orderId().equals(orderId))
                .toList();
    }

    @Override
    public synchronized List<LedgerEntry> ledgerFor(String orderId) {
        return ledger.stream()
                .filter(entry -> orderId == null || entry.orderId().equals(orderId))
                .toList();
    }

    private void save(PaymentRecord payment) {
        byKey.put(payment.idempotencyKey(), payment);
        byId.put(payment.paymentId(), payment);
    }

    private LedgerEntry ledgerEntry(PaymentRecord payment, String kind, Instant createdAt) {
        return new LedgerEntry(
                payment.paymentId(), payment.orderId(), kind, payment.amount(), createdAt.toString()
        );
    }
}
