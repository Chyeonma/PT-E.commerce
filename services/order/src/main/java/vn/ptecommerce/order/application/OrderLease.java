package vn.ptecommerce.order.application;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import vn.ptecommerce.order.domain.OrderStore;

/** One token belongs to one drive invocation, even if instanceId is reused. */
public final class OrderLease implements AutoCloseable {
    public static final class LostException extends RuntimeException {
        public LostException(String orderId) {
            super("Lost lease for " + orderId);
        }
    }

    private final OrderStore store;
    private final String orderId;
    private final String token;
    private final long leaseMs;
    private final ScheduledExecutorService scheduler;
    private boolean lost;
    private boolean closed;

    public OrderLease(OrderStore store, String orderId, String token, long leaseMs) {
        this.store = store;
        this.orderId = orderId;
        this.token = token;
        this.leaseMs = leaseMs;
        scheduler = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("order-lease").factory());
    }

    public void start() {
        ensureActive();
        long heartbeatMs = Math.max(1, leaseMs / 3);
        scheduler.scheduleWithFixedDelay(this::heartbeat, heartbeatMs, heartbeatMs, TimeUnit.MILLISECONDS);
    }

    public synchronized void ensureActive() {
        if (lost || closed) {
            throw new LostException(orderId);
        }

        boolean renewed = store.renewLease(orderId, token, leaseMs);
        if (!renewed) {
            lost = true;
            throw new LostException(orderId);
        }
    }

    private synchronized void heartbeat() {
        if (closed || lost) {
            return;
        }

        try {
            ensureActive();
        } catch (RuntimeException exception) {
            lost = true;
            System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING,
                    "Cannot renew lease for " + orderId);
        }
    }

    @Override
    public synchronized void close() {
        closed = true;
        scheduler.shutdownNow();
    }
}
