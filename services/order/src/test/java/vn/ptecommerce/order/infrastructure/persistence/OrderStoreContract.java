package vn.ptecommerce.order.infrastructure.persistence;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import vn.ptecommerce.order.TestOrders;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.domain.OrderState;
import vn.ptecommerce.order.domain.OrderStore;

abstract class OrderStoreContract {
    OrderStore first;
    OrderStore second;

    abstract void createStores() throws Exception;
    abstract void expire(String orderId) throws Exception;

    @BeforeEach void initialize() throws Exception {
        createStores();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(() -> first.init());
            var b = executor.submit(() -> second.init());
            a.get();
            b.get();
        }
    }

    @Test void concurrentRequestsDeduplicateAndRejectChangedInput() throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(() -> first.create(TestOrders.order("same-key"), "A", 60000));
            var b = executor.submit(() -> second.create(TestOrders.order("same-key"), "B", 60000));
            OrderStore.CreatedOrder firstResult = a.get();
            OrderStore.CreatedOrder secondResult = b.get();
            assertNotEquals(firstResult.created(), secondResult.created());
            assertEquals(firstResult.order().orderId, secondResult.order().orderId);
            Order changed = TestOrders.order("same-key");
            changed.requestHash = "different-customer-or-items";
            assertEquals(OrderException.Code.IDEMPOTENCY_KEY_MISMATCH,
                    assertThrows(OrderException.class, () -> first.create(changed, "A", 60000)).code());
            assertNull(first.claimNext("C", 60000, 0, Set.of()));
        }
    }

    @Test void expiredTokenCannotOverwriteOrReleaseNewLeaseWithSameOwner() throws Exception {
        Order order = TestOrders.order("fence");
        var old = first.create(order, "same-instance", 60000);
        expire(order.orderId);
        assertFalse(first.save(order, old.leaseToken(), 60000));
        assertFalse(first.renewLease(order.orderId, old.leaseToken(), 60000));

        var current = second.claimNext("same-instance", 60000, 0, Set.of());
        assertNotEquals(old.leaseToken(), current.leaseToken());
        Order progressed = current.order();
        progressed.state = OrderState.PAID;
        assertTrue(second.save(progressed, current.leaseToken(), 60000));
        assertFalse(first.save(order, old.leaseToken(), 60000));
        first.release(order.orderId, old.leaseToken());
        assertNull(first.claimNext("other", 60000, 0, Set.of()));
        assertEquals(OrderState.PAID, first.get(order.orderId).state);
        assertTrue(second.renewLease(order.orderId, current.leaseToken(), 60000));
        second.release(order.orderId, current.leaseToken());
        assertNotNull(first.claimNext("other", 60000, 0, Set.of()));
    }

    @Test void legacyOrderWithoutHashReplaysAfterPricing() {
        Order old = TestOrders.order("legacy");
        old.requestHash = null;
        old.items = List.of(new vn.ptecommerce.order.domain.OrderItem("P1", 2, 10L));
        old.state = OrderState.COMPLETED;
        first.create(old, "A", 60000);
        var replay = second.create(TestOrders.order("legacy"), "B", 60000);
        assertFalse(replay.created());
        assertEquals(old.orderId, replay.order().orderId);
    }

    @Test void claimsHonorAgeExclusionsAndTerminalStates() throws Exception {
        Order active = TestOrders.order(null);
        Order terminal = TestOrders.order(null);
        terminal.state = OrderState.FAILED;
        for (Order order : List.of(active, terminal)) {
            var created = first.create(order, "A", 60000);
            first.release(order.orderId, created.leaseToken());
        }

        assertNull(first.claimNext("B", 60000, 60000, Set.of()));
        assertNull(first.claimNext("B", 60000, 0, Set.of(active.orderId)));
        var claimed = second.claimNext("B", 60000, 0, Set.of());
        assertEquals(active.orderId, claimed.order().orderId);
        assertNull(first.claimNext("C", 60000, 0, Set.of()));
    }

    @Test void concurrentWorkersClaimDifferentOrders() throws Exception {
        for (int index = 0; index < 2; index++) {
            var created = first.create(TestOrders.order(null), "request", 60000);
            first.release(created.order().orderId, created.leaseToken());
        }
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(() -> first.claimNext("A", 60000, 0, Set.of()));
            var b = executor.submit(() -> second.claimNext("B", 60000, 0, Set.of()));
            assertNotEquals(a.get().order().orderId, b.get().order().orderId);
        }
    }

    @Test void returnedSnapshotsCannotMutatePersistedState() {
        Order input = TestOrders.order(null);
        var created = first.create(input, "A", 60000);
        input.state = OrderState.FAILED;
        created.order().history.clear();
        Order read = first.get(input.orderId);
        read.items.clear();
        assertEquals(OrderState.CREATED, second.get(input.orderId).state);
        assertEquals(1, second.get(input.orderId).history.size());
        assertEquals(1, second.get(input.orderId).items.size());
    }
}
