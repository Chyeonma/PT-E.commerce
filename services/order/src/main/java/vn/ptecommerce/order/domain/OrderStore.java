package vn.ptecommerce.order.domain;

import java.util.Set;

public interface OrderStore extends AutoCloseable {
    record CreatedOrder(Order order, boolean created, String leaseToken) {}
    record ClaimedOrder(Order order, String leaseToken) {}

    final class StorageException extends RuntimeException {
        public StorageException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    default void init() {}
    CreatedOrder create(Order order, String owner, long leaseMs);
    Order get(String orderId);
    boolean save(Order order, String leaseToken, long leaseMs);
    boolean renewLease(String orderId, String leaseToken, long leaseMs);
    void release(String orderId, String leaseToken);
    ClaimedOrder claimNext(String owner, long leaseMs, long minAgeMs, Set<String> excludedIds);

    @Override
    default void close() {}
}
