package vn.ptecommerce.order.domain;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import vn.ptecommerce.order.TestOrders;
import vn.ptecommerce.order.application.CreateOrderCommand;

import vn.ptecommerce.order.infrastructure.json.Json;

class OrderTest {
    @Test void fingerprintMatchesRealNodeFixturesIncludingUnicodeAndLoneSurrogates() throws Exception {
        JsonNode fixtures = Json.MAPPER.readTree(getClass().getResourceAsStream("/node-order-fixtures.json"));
        for (JsonNode fixture : fixtures.path("fingerprints")) {
            JsonNode body = fixture.path("body");
            List<OrderItem> items = List.of(new OrderItem(body.path("items").get(0).path("sku").stringValue(),
                    body.path("items").get(0).path("quantity").longValue()));
            String type = body.path("payment").path("type").stringValue("card");
            PaymentMethod method = new PaymentMethod(type, body.path("payment").path("token").stringValue());
            String hash = OrderFingerprint.of(body.path("customerId").stringValue(), items, method);
            assertEquals(fixture.path("hash").stringValue(), hash);
        }
    }

    @Test void legacyJsonReplaysWithAndWithoutStoredHash() throws Exception {
        JsonNode fixtures = Json.MAPPER.readTree(getClass().getResourceAsStream("/node-order-fixtures.json"));
        Order legacy = Json.MAPPER.treeToValue(fixtures.path("legacy"), Order.class);
        Order incoming = TestOrders.order("legacy-key");
        legacy.assertSameRequest(incoming);
        legacy.requestHash = null;
        legacy.assertSameRequest(incoming);
        incoming.requestHash = "different";
        assertEquals(OrderException.Code.IDEMPOTENCY_KEY_MISMATCH,
                assertThrows(OrderException.class, () -> legacy.assertSameRequest(incoming)).code());
    }

    @Test void totalRejectsUnsafeMultiplicationAdditionAndLongOverflow() {
        assertEquals(20, OrderAmounts.total(List.of(new OrderItem("P1", 2, 10L))));
        for (List<OrderItem> items : List.of(
                List.of(new OrderItem("P1", 2, OrderAmounts.MAX_AMOUNT)),
                List.of(new OrderItem("P1", 1, OrderAmounts.MAX_AMOUNT), new OrderItem("P2", 1, 1L)),
                List.of(new OrderItem("P1", Long.MAX_VALUE, 10L)),
                List.of(new OrderItem("P1", 1, 0L)))) {
            assertThrows(OrderException.class, () -> OrderAmounts.total(items));
        }
    }

    @Test void onlyValidStateTransitionsAreAllowedAndCopiesAreIsolated() {
        Order original = TestOrders.order(null);
        Order copy = original.copy();
        copy.moveTo(OrderState.PRICED, null, Instant.now());
        assertEquals(OrderState.CREATED, original.state);
        assertEquals(1, original.history.size());
        assertEquals(2, copy.history.size());
        assertThrows(IllegalStateException.class, () -> copy.moveTo(OrderState.COMPLETED, null, Instant.now()));
    }

    @Test void commandValidatesCustomerItemsQuantitiesAndPayment() {
        assertThrows(OrderException.class, () -> new CreateOrderCommand("", TestOrders.command().items(), TestOrders.command().payment()));
        assertThrows(OrderException.class, () -> new CreateOrderCommand("c1", List.of(), TestOrders.command().payment()));
        assertThrows(OrderException.class, () -> new CreateOrderCommand("c1",
                List.of(new OrderItem("P1", 1), new OrderItem("P1", 2)), TestOrders.command().payment()));
        assertThrows(OrderException.class, () -> new CreateOrderCommand("c1",
                List.of(new OrderItem("P1", OrderAmounts.MAX_AMOUNT + 1)), TestOrders.command().payment()));
        assertThrows(OrderException.class, () -> new CreateOrderCommand("c1", TestOrders.command().items(), null));
    }
}
