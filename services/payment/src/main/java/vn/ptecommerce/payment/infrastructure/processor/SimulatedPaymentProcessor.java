package vn.ptecommerce.payment.infrastructure.processor;

import vn.ptecommerce.payment.domain.PaymentMethod;
import vn.ptecommerce.payment.domain.PaymentProcessor;

/** Demo payment processor; all token-specific behavior is kept out of the service. */
public final class SimulatedPaymentProcessor implements PaymentProcessor {
    private final long processingDelayMs;
    private final boolean faultsEnabled;

    public SimulatedPaymentProcessor(long processingDelayMs, boolean faultsEnabled) {
        this.processingDelayMs = processingDelayMs;
        this.faultsEnabled = faultsEnabled;
    }

    @Override
    public Result charge(PaymentMethod method) throws InterruptedException {
        if (processingDelayMs > 0) {
            Thread.sleep(processingDelayMs);
        }
        String failureCode = switch (method.token()) {
            case "tok_declined" -> "card_declined";
            case "tok_insufficient" -> "insufficient_funds";
            default -> null;
        };
        boolean succeeded = failureCode == null;
        boolean dropResponse = faultsEnabled && method.token().equals("tok_lost_response");
        return new Result(succeeded, failureCode, dropResponse);
    }
}
