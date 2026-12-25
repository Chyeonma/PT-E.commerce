package vn.ptecommerce.order.application;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderStore;

/** Mỗi lượt chỉ thử lại một lần cho mỗi đơn còn dang dở. */
@Component
public final class OrderReconciler implements AutoCloseable {
    private final OrderOrchestrator orchestrator;
    private final AtomicBoolean running = new AtomicBoolean();
    private volatile boolean stopped;

    public OrderReconciler(OrderOrchestrator orchestrator) {
        this.orchestrator = orchestrator;
    }

    @Scheduled(initialDelayString = "${order.reconcile-interval-ms}",
               fixedDelayString = "${order.reconcile-interval-ms}")
    public void scheduledRun() {
        try {
            runOnce(orchestrator.reconcileMinAgeMs(), 20);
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
                OrderStore.ClaimedOrder claimed = orchestrator.claimNext(minAgeMs, visited);
                if (claimed == null) {
                    break;
                }

                visited.add(claimed.order().orderId);
                try {
                    results.add(orchestrator.drive(claimed.order(), claimed.leaseToken()));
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
    }
}
