package vn.ptecommerce.payment;

class MemoryPaymentStoreTest extends PaymentStoreContract {
    @Override PaymentStore[] stores() {
        var store = new MemoryPaymentStore();
        return new PaymentStore[]{store, store};
    }
}
