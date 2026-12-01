package vn.ptecommerce.payment.infrastructure.persistence;

import vn.ptecommerce.payment.domain.PaymentStore;

class MemoryPaymentStoreTest extends PaymentStoreContract {
    @Override PaymentStore[] stores() {
        var store = new MemoryPaymentStore();
        return new PaymentStore[]{store, store};
    }
}
