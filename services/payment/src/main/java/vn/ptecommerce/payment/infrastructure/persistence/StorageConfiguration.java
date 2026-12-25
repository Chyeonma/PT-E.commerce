package vn.ptecommerce.payment.infrastructure.persistence;

import com.zaxxer.hikari.HikariDataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.type.AnnotatedTypeMetadata;
import vn.ptecommerce.payment.domain.PaymentStore;

@Configuration(proxyBeanMethods = false)
class StorageConfiguration {
    private static final Logger log = LoggerFactory.getLogger(StorageConfiguration.class);

    static class DatabaseConfigured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return !context.getEnvironment().getProperty("DATABASE_URL", "").isBlank();
        }
    }

    @Bean
    @Conditional(DatabaseConfigured.class)
    HikariDataSource dataSource(@Value("${DATABASE_URL}") String url) {
        var pool = new HikariDataSource();
        pool.setDataSource(DatabaseConnections.create(url));
        pool.setInitializationFailTimeout(-1);
        pool.setConnectionTimeout(3000);
        return pool;
    }

    @Bean
    PaymentStore paymentStore(@Nullable HikariDataSource pool) throws InterruptedException {
        if (pool == null) {
            log.warn("No DATABASE_URL: using in-memory storage for one process only");
            return new MemoryPaymentStore();
        }
        // Khi các replica dùng chung PostgreSQL, luôn chờ DB sẵn sàng để tránh tách dữ liệu.
        var store = new PostgresPaymentStore(pool);
        for (long delay = 500; ; delay = Math.min(5000, delay * 2)) {
            try {
                store.init();
                return store;
            } catch (PaymentStore.StorageException failure) {
                log.warn("PostgreSQL initialization failed, retrying in {} ms", delay, failure);
                Thread.sleep(delay);
            }
        }
    }
}
