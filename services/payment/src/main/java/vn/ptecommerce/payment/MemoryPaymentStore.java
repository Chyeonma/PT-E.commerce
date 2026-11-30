package vn.ptecommerce.payment;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** One process only. Synchronization is required because HTTP uses multiple Java threads. */
final class MemoryPaymentStore implements PaymentStore {
    private final Map<String, PaymentRecord> byKey = new LinkedHashMap<>();
    private final Map<String, PaymentRecord> byId = new LinkedHashMap<>();
    private final List<LedgerEntry> ledger = new ArrayList<>();

    @Override public synchronized Begin begin(NewPayment input) {
        Instant now = Instant.now();
        PaymentRecord existing = byKey.get(input.key());
        if (existing == null) {
            PaymentRecord payment = new PaymentRecord(input.paymentId(), input.key(), input.requestHash(),
                    input.orderId(), input.amount(), input.currency(), "PROCESSING", null, input.owner(),
                    now.plusMillis(input.leaseMs()), now, now);
            put(payment);
            return new Begin(payment, true);
        }
        if (existing.status().equals("PROCESSING") && existing.leaseUntil().isBefore(now)
                && existing.requestHash().equals(input.requestHash())) {
            PaymentRecord payment = existing.lease(input.owner(), now.plusMillis(input.leaseMs()), now);
            put(payment);
            return new Begin(payment, true);
        }
        return new Begin(existing, false);
    }

    @Override public synchronized PaymentRecord complete(String id, boolean succeeded, String failureCode) {
        PaymentRecord payment = byId.get(id);
        if (payment == null) throw new IllegalArgumentException("payment not found");
        if (!payment.status().equals("PROCESSING")) return payment;
        if (succeeded) ledger.add(entry(payment, "charge"));
        PaymentRecord result = payment.finish(succeeded ? "SUCCEEDED" : "FAILED", failureCode, Instant.now());
        put(result);
        return result;
    }

    @Override public synchronized Refund refund(String id) {
        PaymentRecord payment = byId.get(id);
        if (payment == null) return new Refund(null, null, false);
        if (payment.status().equals("REFUNDED")) return new Refund(payment, null, false);
        if (!payment.status().equals("SUCCEEDED")) return new Refund(payment, "not_refundable", false);
        ledger.add(entry(payment, "refund"));
        PaymentRecord result = payment.finish("REFUNDED", null, Instant.now());
        put(result);
        return new Refund(result, null, true);
    }

    @Override public synchronized PaymentRecord get(String id) { return byId.get(id); }

    @Override public synchronized List<PaymentRecord> listByOrder(String orderId) {
        return byId.values().stream().filter(p -> p.orderId().equals(orderId)).toList();
    }

    @Override public synchronized List<LedgerEntry> ledgerFor(String orderId) {
        return ledger.stream().filter(e -> orderId == null || e.orderId().equals(orderId)).toList();
    }

    private void put(PaymentRecord payment) {
        byKey.put(payment.key(), payment);
        byId.put(payment.paymentId(), payment);
    }

    private LedgerEntry entry(PaymentRecord p, String kind) {
        return new LedgerEntry(p.paymentId(), p.orderId(), kind, p.amount(), Instant.now().toString());
    }
}
