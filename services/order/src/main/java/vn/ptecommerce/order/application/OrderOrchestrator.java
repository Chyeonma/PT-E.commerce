package vn.ptecommerce.order.application;

import java.util.function.BiConsumer;
import java.time.Clock;
import vn.ptecommerce.order.domain.OrderState;

import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.domain.OrderFingerprint;
import vn.ptecommerce.order.domain.OrderStore;

/** Creates orders and persists every workflow step under a live lease. */
public final class OrderOrchestrator {
    public record CreateResult(Order order, boolean replayed) {}

    private final OrderStore store;
    private final OrderWorkflow workflow;
    private final OrderSettings settings;
    private final Clock clock;
    private final String instanceId;
    private final BiConsumer<String, OrderState> onChange;

    public OrderOrchestrator(OrderStore store, OrderClients clients, OrderSettings settings,
                             String instanceId, Clock clock) {
        this(store, clients, settings, instanceId, clock, (id, state) -> {});
    }

    public OrderOrchestrator(OrderStore store, OrderClients clients, OrderSettings settings,
                             String instanceId, Clock clock,
                             BiConsumer<String, OrderState> onChange) {
        this.store = store;
        this.settings = settings;
        this.instanceId = instanceId;
        this.onChange = onChange;
        this.clock = clock;
        workflow = new OrderWorkflow(clients, settings, clock);
    }

    public CreateResult create(CreateOrderCommand command, String clientKey) throws InterruptedException {
        String requestHash = OrderFingerprint.of(command.customerId(), command.items(), command.payment());
        Order newOrder = Order.create(command.customerId(), command.items(), command.payment(),
                requestHash, clientKey, clock.instant());

        OrderStore.CreatedOrder created = store.create(newOrder, instanceId, settings.leaseMs());
        if (!created.created()) {
            return new CreateResult(created.order(), true);
        }

        onChange.accept(created.order().orderId, created.order().state);
        Order processed = drive(created.order(), created.leaseToken());
        return new CreateResult(processed, false);
    }

    public Order get(String orderId) {
        Order order = store.get(orderId);
        if (order == null) {
            throw new OrderException(OrderException.Code.NOT_FOUND, "order " + orderId + " not found");
        }
        return order;
    }

    public Order drive(Order order, String leaseToken) throws InterruptedException {
        Order current = order.copy();
        OrderLease lease = new OrderLease(store, current.orderId, leaseToken, settings.leaseMs());

        try {
            lease.start();
            while (!current.state.isTerminal()) {
                lease.ensureActive();
                OrderState previous = current.state;
                OrderWorkflow.Progress progress = workflow.nextStep(current, lease);
                lease.ensureActive();

                boolean saved = store.save(current, leaseToken, settings.leaseMs());
                if (!saved) {
                    throw new OrderLease.LostException(current.orderId);
                }
                if (current.state != previous) {
                    onChange.accept(current.orderId, current.state);
                }
                if (progress == OrderWorkflow.Progress.WAIT) {
                    break;
                }
            }
            return current;
        } catch (OrderLease.LostException exception) {
            // Another driver owns the latest state. Never return this driver's unsaved changes.
            return get(current.orderId);
        } finally {
            lease.close();
            store.release(current.orderId, leaseToken);
        }
    }

    public OrderStore store() {
        return store;
    }

    public String instanceId() {
        return instanceId;
    }

    public OrderSettings settings() {
        return settings;
    }
}
