package vn.ptecommerce.payment.api;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import vn.ptecommerce.payment.application.ChargeCommand;
import vn.ptecommerce.payment.application.PaymentException;
import vn.ptecommerce.payment.domain.PaymentMethod;

record ChargeRequest(@NotEmpty String orderId, @NotNull BigDecimal amount, @NotEmpty String currency,
                     @NotNull PaymentMethod method, String chargeBefore) {
    ChargeCommand toCommand() {
        try {
            Instant deadline = chargeBefore == null ? null : Instant.parse(chargeBefore);
            return new ChargeCommand(orderId, amount.longValueExact(), currency, method, deadline);
        } catch (ArithmeticException e) {
            throw new PaymentException(PaymentException.Code.INVALID_REQUEST, "amount must be a positive integer");
        } catch (DateTimeParseException e) {
            throw new PaymentException(PaymentException.Code.INVALID_REQUEST, "chargeBefore must be an ISO-8601 instant");
        }
    }
}
