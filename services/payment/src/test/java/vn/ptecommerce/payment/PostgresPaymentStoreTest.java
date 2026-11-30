package vn.ptecommerce.payment;

import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "PAYMENT_TEST_DATABASE_URL", matches = ".+")
class PostgresPaymentStoreTest extends PaymentStoreContract {
    @Override PaymentStore[] stores() {
        String url = System.getenv("PAYMENT_TEST_DATABASE_URL");
        return new PaymentStore[]{new PostgresPaymentStore(url), new PostgresPaymentStore(url)};
    }
}
