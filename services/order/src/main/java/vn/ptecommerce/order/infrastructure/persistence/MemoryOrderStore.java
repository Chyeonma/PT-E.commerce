package vn.ptecommerce.order.infrastructure.persistence;

import java.time.Clock;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderStore;

public final class MemoryOrderStore implements OrderStore {
    private static final class StoredOrder {
        Order order;
        String token;
        long lockedUntil;
        long updatedAt;
    }

    private final Map<String, StoredOrder> orders = new LinkedHashMap<>();
    private final Map<String, String> clientKeys = new HashMap<>();
    private final Clock clock;

    public MemoryOrderStore() {
        this(Clock.systemUTC());
    }

    public MemoryOrderStore(Clock clock) {
        this.clock = clock;
    }

    @Override
    public synchronized CreatedOrder create(Order order, String owner, long leaseMs) {
        String existingId = clientKeys.get(order.clientKey);
        if (existingId != null) {
            Order existing = orders.get(existingId).order;
            existing.assertSameRequest(order);
            return new CreatedOrder(existing.copy(), false, null);
        }

        StoredOrder row = new StoredOrder();
        row.order = order.copy();
        row.token = UUID.randomUUID().toString();
        row.lockedUntil = clock.millis() + leaseMs;
        row.updatedAt = clock.millis();
        orders.put(order.orderId, row);

        if (order.clientKey != null && !order.clientKey.isEmpty()) {
            clientKeys.put(order.clientKey, order.orderId);
        }
        return new CreatedOrder(order.copy(), true, row.token);
    }

    @Override
    public synchronized Order get(String orderId) {
        StoredOrder row = orders.get(orderId);
        if (row == null) {
            return null;
        }
        return row.order.copy();
    }

    @Override
    public synchronized boolean save(Order order, String leaseToken, long leaseMs) {
        StoredOrder row = orders.get(order.orderId);
        if (!owns(row, leaseToken)) {
            return false;
        }

        row.order = order.copy();
        row.updatedAt = clock.millis();
        row.lockedUntil = clock.millis() + leaseMs;
        return true;
    }

    @Override
    public synchronized boolean renewLease(String orderId, String leaseToken, long leaseMs) {
        StoredOrder row = orders.get(orderId);
        if (!owns(row, leaseToken)) {
            return false;
        }

        row.lockedUntil = clock.millis() + leaseMs;
        return true;
    }

    @Override
    public synchronized void release(String orderId, String leaseToken) {
        StoredOrder row = orders.get(orderId);
        if (row != null && leaseToken != null && Objects.equals(row.token, leaseToken)) {
            row.token = null;
            row.lockedUntil = 0;
        }
    }

    @Override
    public synchronized ClaimedOrder claimNext(String owner, long leaseMs, long minAgeMs, Set<String> excludedIds) {
        StoredOrder candidate = null;
        long now = clock.millis();

        for (StoredOrder row : orders.values()) {
            if (row.order.state.isTerminal() || excludedIds.contains(row.order.orderId)) {
                continue;
            }
            if (row.lockedUntil > now || row.updatedAt > now - minAgeMs) {
                continue;
            }
            if (candidate == null || row.updatedAt < candidate.updatedAt) {
                candidate = row;
            }
        }

        if (candidate == null) {
            return null;
        }
        candidate.token = UUID.randomUUID().toString();
        candidate.lockedUntil = now + leaseMs;
        return new ClaimedOrder(candidate.order.copy(), candidate.token);
    }

    private boolean owns(StoredOrder row, String token) {
        return row != null && token != null && token.equals(row.token) && row.lockedUntil > clock.millis();
    }
}
