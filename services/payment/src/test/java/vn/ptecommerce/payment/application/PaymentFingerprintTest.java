package vn.ptecommerce.payment.application;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

import vn.ptecommerce.payment.domain.PaymentMethod;

class PaymentFingerprintTest {
    @Test void matchesThePreviousNodeFingerprint() {
        var command = new ChargeCommand("ord_test", 300000, "VND", new PaymentMethod("card", "tok_ok"));
        assertEquals("6313af600fd7e0b26ac5cb55c50da224c3b8bfc367aff92d191224079d4e0814",
                PaymentFingerprint.of(command));
    }

    @Test void preservesUnicodeAndControlEscapes() {
        var command = new ChargeCommand("đơn_😀" + (char) 15, 1, "VND",
                new PaymentMethod("card", "tok_" + (char) 0xd800));
        assertEquals("b6ba283720f5c3ed4cc465767db9cee1ba86f4d61468f18c02d853ace40b54f1",
                PaymentFingerprint.of(command));
    }
}
