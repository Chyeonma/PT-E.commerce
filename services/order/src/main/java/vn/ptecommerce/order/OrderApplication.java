package vn.ptecommerce.order;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.scheduling.annotation.EnableScheduling;

// DATABASE_URL is optional. StorageConfiguration selects memory or a PostgreSQL pool.
@SpringBootApplication(exclude = DataSourceAutoConfiguration.class)
@EnableScheduling
public class OrderApplication {
    public static void main(String[] args) {
        SpringApplication.run(OrderApplication.class, args);
    }
}
