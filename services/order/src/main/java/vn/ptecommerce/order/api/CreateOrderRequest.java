package vn.ptecommerce.order.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;
import vn.ptecommerce.order.application.CreateOrderCommand;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.PaymentMethod;

public record CreateOrderRequest(
        @NotEmpty String customerId,
        @NotEmpty @Size(max = 50) List<@NotNull @Valid Item> items,
        @NotNull PaymentMethod payment) {

    public record Item(@NotEmpty String sku, @NotNull BigDecimal quantity) {
        OrderItem toItem() {
            try {
                return new OrderItem(sku, quantity.longValueExact());
            } catch (ArithmeticException exception) {
                throw new OrderException(OrderException.Code.BAD_REQUEST,
                        "item.quantity must be a positive safe integer");
            }
        }
    }

    CreateOrderCommand toCommand() {
        return new CreateOrderCommand(customerId, items.stream().map(Item::toItem).toList(), payment);
    }
}
