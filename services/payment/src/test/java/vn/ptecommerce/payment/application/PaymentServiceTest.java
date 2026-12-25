package vn.ptecommerce.payment.application;

import static org.junit.jupiter.api.Assertions.*;

import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

import vn.ptecommerce.payment.domain.PaymentMethod;
import vn.ptecommerce.payment.domain.PaymentProcessor;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.infrastructure.persistence.MemoryPaymentStore;

class PaymentServiceTest {
    private final MemoryPaymentStore store = new MemoryPaymentStore();

    @Test void replayAfterRefundDoesNotCallTheProcessorAgain() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        PaymentProcessor processor = method -> {
            calls.incrementAndGet();
            return new PaymentProcessor.Result(true, null, false);
        };
        var service = new PaymentService(store, processor, "test", 10000);
        ChargeCommand command = command(300000);

        var original = service.charge("key", command);
        service.refund(original.payment().paymentId());
        var replay = service.charge("key", command);

        assertEquals(1, calls.get());
        assertTrue(replay.replayed());
        assertEquals(original.payment(), replay.payment());
        assertEquals(PaymentStatus.REFUNDED, service.get(original.payment().paymentId()).status());
    }

    @Test void rejectsDifferentContentWithoutChargingAgain() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        PaymentProcessor processor = method -> {
            calls.incrementAndGet();
            return new PaymentProcessor.Result(true, null, false);
        };
        var service = new PaymentService(store, processor, "test", 10000);
        service.charge("key", command(300000));

        PaymentException error = assertThrows(PaymentException.class,
                () -> service.charge("key", command(1)));
        assertEquals(PaymentException.Code.IDEMPOTENCY_KEY_MISMATCH, error.code());
        assertEquals(1, calls.get());
    }

    @Test void refundFailureExposesBusinessContextWithoutAnHttpResponse() throws Exception {
        PaymentProcessor declined = method -> new PaymentProcessor.Result(false, "card_declined", false);
        var service = new PaymentService(store, declined, "test", 10000);
        String paymentId = service.charge("key", command(300000)).payment().paymentId();

        PaymentException error = assertThrows(PaymentException.class, () -> service.refund(paymentId));
        assertEquals(PaymentException.Code.NOT_REFUNDABLE, error.code());
        assertEquals(PaymentStatus.FAILED, error.payment().status());
    }

    @Test void validatesCommandsOutsideTheHttpLayer() {
        PaymentException invalid = assertThrows(PaymentException.class, () -> command(0));
        assertEquals(PaymentException.Code.INVALID_REQUEST, invalid.code());

        var service = new PaymentService(store, method -> fail("Blank key reached processor"), "test", 10000);
        PaymentException blank = assertThrows(PaymentException.class, () -> service.charge("   ", command(300000)));
        assertEquals(PaymentException.Code.IDEMPOTENCY_KEY_REQUIRED, blank.code());
        assertTrue(store.listByOrder("order-1").isEmpty());
    }

    private ChargeCommand command(long amount) {
        return new ChargeCommand("order-1", amount, "VND", new PaymentMethod("card", "tok_ok"));
    }
}
