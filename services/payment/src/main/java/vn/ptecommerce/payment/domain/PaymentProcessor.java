package vn.ptecommerce.payment.domain;

/** The payment operation required by the application, independent of a particular provider. */
@FunctionalInterface
public interface PaymentProcessor {
    record Result(boolean succeeded, String failureCode, boolean dropResponse) {}

    Result charge(PaymentMethod method) throws InterruptedException;
}
