package vn.ptecommerce.order.application;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderStore;

/** Claims one pending order immediately before driving it. */
public final class OrderReconciler implements AutoCloseable {
    private final OrderOrchestrator orchestrator;
    private final ScheduledExecutorService scheduler;
    private final AtomicBoolean running = new AtomicBoolean();
    private final AtomicBoolean started = new AtomicBoolean();
    private volatile boolean stopped;

    public OrderReconciler(OrderOrchestrator orchestrator) {
        this.orchestrator = orchestrator;
        scheduler = Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().daemon().name("order-reconciler").factory());
    }

    public void start() {
        if (stopped || !started.compareAndSet(false, true)) {
            return;
        }
        long intervalMs = orchestrator.settings().reconcileIntervalMs();
        scheduler.scheduleWithFixedDelay(this::scheduledRun, intervalMs, intervalMs, TimeUnit.MILLISECONDS);
    }

    private void scheduledRun() {
        try {
            runOnce(orchestrator.settings().reconcileMinAgeMs(), 20);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException exception) {
            logFailure("Cannot claim pending orders", exception);
        }
    }

    public List<Order> runOnce(long minAgeMs, int limit) throws InterruptedException {
        List<Order> results = new ArrayList<>();
        if (stopped || !running.compareAndSet(false, true)) {
            return results;
        }

        try {
            Set<String> visited = new HashSet<>();
            for (int index = 0; index < limit && !stopped; index++) {
                OrderStore.ClaimedOrder claimed = orchestrator.store().claimNext(
                        orchestrator.instanceId(), orchestrator.settings().leaseMs(), minAgeMs, visited);
                if (claimed == null) {
                    break;
                }

                visited.add(claimed.order().orderId);
                try {
                    Order processed = orchestrator.drive(claimed.order(), claimed.leaseToken());
                    results.add(processed);
                } catch (RuntimeException exception) {
                    logFailure("Cannot reconcile " + claimed.order().orderId, exception);
                }
            }
            return results;
        } finally {
            running.set(false);
        }
    }

    private void logFailure(String message, RuntimeException exception) {
        System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING, message, exception);
    }

    @Override
    public void close() {
        stopped = true;
        scheduler.shutdownNow();
        try {
            if (!scheduler.awaitTermination(10, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Order reconciliation did not stop");
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
    }
}
