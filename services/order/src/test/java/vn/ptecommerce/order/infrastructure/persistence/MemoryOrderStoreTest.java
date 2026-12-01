package vn.ptecommerce.order.infrastructure.persistence;

import vn.ptecommerce.order.MutableClock;

class MemoryOrderStoreTest extends OrderStoreContract {
    private MutableClock clock;

    @Override
    void createStores() {
        clock = new MutableClock();
        first = new MemoryOrderStore(clock);
        second = first;
    }

    @Override
    void expire(String orderId) {
        clock.advance(60001);
    }
}
