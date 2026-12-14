package vn.ptecommerce.order.application;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Clock;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import vn.ptecommerce.order.FakeOrderClients;
import vn.ptecommerce.order.MutableClock;
import vn.ptecommerce.order.TestOrders;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderAmounts;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.OrderState;
import vn.ptecommerce.order.domain.OrderStore;
import vn.ptecommerce.order.infrastructure.persistence.MemoryOrderStore;

class OrderOrchestratorTest {
    private MemoryOrderStore store;
    private FakeOrderClients clients;
    private OrderOrchestrator orchestrator;

    @BeforeEach void initialize() {
        store = new MemoryOrderStore();
        clients = new FakeOrderClients();
        orchestrator = create(store, clients, OrderSettings.defaults());
    }

    private OrderOrchestrator create(OrderStore store, OrderClients clients, OrderSettings settings) {
        return new OrderOrchestrator(store, clients, settings, "same-instance", Clock.systemUTC());
    }

    @Test void completesAndReplaysWithoutRepeatingSideEffects() throws Exception {
        Order result = orchestrator.create(TestOrders.command(), "client-key").order();
        assertEquals(OrderState.COMPLETED, result.state);
        assertEquals(20, result.totalAmount);
        assertEquals(List.of("price", "reserve", "charge", "confirm"), clients.calls);
        assertTrue(orchestrator.create(TestOrders.command(), "client-key").replayed());
        assertEquals(4, clients.calls.size());
    }

    @Test void concurrentCreateRequestsProduceOneWorkflow() throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var requests = new java.util.ArrayList<java.util.concurrent.Future<OrderOrchestrator.CreateResult>>();
            for (int index = 0; index < 20; index++) {
                requests.add(executor.submit(() -> orchestrator.create(TestOrders.command(), "concurrent")));
            }
            Set<String> orderIds = new java.util.HashSet<>();
            int created = 0;
            for (var request : requests) {
                var result = request.get();
                orderIds.add(result.order().orderId);
                if (!result.replayed()) {
                    created++;
                }
            }
            assertEquals(1, orderIds.size());
            assertEquals(1, created);
            assertEquals(1, clients.calls.stream().filter("charge"::equals).count());
        }
    }

    @Test void malformedPaymentSuccessCannotConfirmInventory() throws Exception {
        for (int variant = 0; variant < 5; variant++) {
            final int currentVariant = variant;
            clients = new FakeOrderClients() {
                @Override public ServiceResponse<PaymentResult> charge(Order order) {
                    PaymentResult result = switch (currentVariant) {
                        case 0 -> new PaymentResult("pay", order.orderId, order.totalAmount, "VND", "FAILED", null);
                        case 1 -> new PaymentResult(null, order.orderId, order.totalAmount, "VND", "SUCCEEDED", null);
                        case 2 -> new PaymentResult("pay", "other", order.totalAmount, "VND", "SUCCEEDED", null);
                        case 3 -> new PaymentResult("pay", order.orderId, 999L, "VND", "SUCCEEDED", null);
                        default -> new PaymentResult("pay", order.orderId, order.totalAmount, "USD", "SUCCEEDED", null);
                    };
                    return success(result);
                }
            };
            orchestrator = create(store, clients, OrderSettings.defaults());
            Order result = orchestrator.create(TestOrders.command(), null).order();
            assertEquals(OrderState.PAYMENT_PENDING, result.state);
            assertFalse(clients.calls.contains("confirm"));
        }
    }

    @Test void overflowFailsBeforeReservingOrCharging() throws Exception {
        clients.priceResponse = FakeOrderClients.success(new OrderClients.Price(OrderAmounts.MAX_AMOUNT, "VND"));
        for (List<OrderItem> items : List.of(List.of(new OrderItem("P1", 2)),
                List.of(new OrderItem("P1", 1), new OrderItem("P2", 1)))) {
            var command = new CreateOrderCommand("c1", items, TestOrders.command().payment());
            Order result = orchestrator.create(command, null).order();
            assertEquals("invalid_total_amount", result.failureReason);
            assertFalse(clients.calls.contains("reserve"));
            assertFalse(clients.calls.contains("charge"));
        }
    }

    @Test void zeroPriceAndMixedCurrenciesFailBeforeReservation() throws Exception {
        clients.priceResponse = FakeOrderClients.success(new OrderClients.Price(0L, "VND"));
        assertEquals("pricing_error", orchestrator.create(TestOrders.command(), null).order().failureReason);
        FakeOrderClients mixed = new FakeOrderClients() {
            @Override public ServiceResponse<Price> getPrice(String orderId, String sku) {
                String currency = sku.equals("P1") ? "VND" : "USD";
                return success(new Price(10L, currency));
            }
        };
        var command = new CreateOrderCommand("c1", List.of(new OrderItem("P1", 1), new OrderItem("P2", 1)),
                TestOrders.command().payment());
        assertEquals("mixed_currency", create(store, mixed, OrderSettings.defaults()).create(command, null).order().failureReason);
    }

    @Test void invalidConfirmationAndRefundStayPending() throws Exception {
        clients.confirmResponse = FakeOrderClients.success(new OrderClients.ReservationResult(null, null, null, "CONFIRMED"));
        assertEquals(OrderState.PAID, orchestrator.create(TestOrders.command(), null).order().state);
        clients.confirmResponse = new ServiceResponse<>(409, null, "reservation_expired", false);
        clients.refundResponse = FakeOrderClients.success(new OrderClients.PaymentResult("wrong", "wrong", 20L, "VND", "REFUNDED", null));
        assertEquals(OrderState.REFUND_PENDING, orchestrator.create(TestOrders.command(), null).order().state);
    }

    @Test void heartbeatPreventsTakeoverDuringSlowCharge() throws Exception {
        FakeOrderClients delayed = new FakeOrderClients() {
            @Override public ServiceResponse<PaymentResult> charge(Order order) throws InterruptedException {
                Thread.sleep(500);
                assertNull(store.claimNext("other", 300, 0, Set.of()));
                Thread.sleep(300);
                return super.charge(order);
            }
        };
        OrderSettings shortLease = new OrderSettings(300, 30, 1000, 3, 0, 5000, 0);
        assertEquals(OrderState.COMPLETED, create(store, delayed, shortLease).create(TestOrders.command(), null).order().state);
    }

    @Test void staleDriverCannotOverwriteOrReleaseReclaimedLease() throws Exception {
        MutableClock clock = new MutableClock();
        MemoryOrderStore timedStore = new MemoryOrderStore(clock);
        AtomicReference<OrderStore.ClaimedOrder> takeover = new AtomicReference<>();
        FakeOrderClients losing = new FakeOrderClients() {
            @Override public ServiceResponse<Price> getPrice(String orderId, String sku) {
                clock.advance(60001);
                var claimed = timedStore.claimNext("same-instance", 60000, 0, Set.of());
                takeover.set(claimed);
                claimed.order().state = OrderState.FAILED;
                claimed.order().failureReason = "handled_elsewhere";
                timedStore.save(claimed.order(), claimed.leaseToken(), 60000);
                return success(new Price(10L, "VND"));
            }
        };
        OrderSettings lease = new OrderSettings(60000, 30, 1000, 3, 0, 5000, 0);
        Order result = create(timedStore, losing, lease).create(TestOrders.command(), null).order();
        assertEquals("handled_elsewhere", result.failureReason);
        assertTrue(timedStore.renewLease(result.orderId, takeover.get().leaseToken(), 60000));
    }

    @Test void reconciliationVisitsWaitingOrderOncePerBatch() throws Exception {
        clients.priceResponse = new ServiceResponse<>(503, null, "unavailable", true);
        OrderSettings fastRetry = new OrderSettings(15000, 30, 1000, 1, 0, 5000, 0);
        orchestrator = create(store, clients, fastRetry);
        orchestrator.create(TestOrders.command(), null);
        try (var worker = new OrderReconciler(orchestrator)) {
            assertEquals(1, worker.runOnce(0, 20).size());
            assertEquals(2, clients.calls.size());
        }
    }

    @Test void reconcilerDoesNotPreclaimTheRestOfTheBatch() throws Exception {
        for (int index = 0; index < 2; index++) {
            var created = store.create(TestOrders.order(null), "request", 60000);
            store.release(created.order().orderId, created.leaseToken());
        }
        var firstStep = new java.util.concurrent.atomic.AtomicBoolean(true);
        FakeOrderClients checking = new FakeOrderClients() {
            @Override public ServiceResponse<Price> getPrice(String orderId, String sku) {
                if (firstStep.getAndSet(false)) {
                    var other = store.claimNext("another-worker", 60000, 0, Set.of());
                    assertNotNull(other, "The next order must remain available until it is processed");
                    store.release(other.order().orderId, other.leaseToken());
                }
                return new ServiceResponse<>(503, null, "unavailable", true);
            }
        };
        OrderSettings settings = new OrderSettings(15000, 30, 1000, 1, 0, 5000, 0);
        try (var worker = new OrderReconciler(create(store, checking, settings))) {
            assertEquals(2, worker.runOnce(0, 20).size());
        }
    }
}
