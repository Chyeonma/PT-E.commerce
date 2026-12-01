package vn.ptecommerce.order;

import java.time.Clock;
import java.util.List;
import vn.ptecommerce.order.application.CreateOrderCommand;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderFingerprint;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.PaymentMethod;

public final class TestOrders {
    private TestOrders() {}

    public static CreateOrderCommand command() {
        return new CreateOrderCommand("c1", List.of(new OrderItem("P1", 2)), new PaymentMethod("card", "tok_ok"));
    }

    public static Order order(String key) {
        CreateOrderCommand command = command();
        String hash = OrderFingerprint.of(command.customerId(), command.items(), command.payment());
        return Order.create(command.customerId(), command.items(), command.payment(), hash, key, Clock.systemUTC().instant());
    }
}
