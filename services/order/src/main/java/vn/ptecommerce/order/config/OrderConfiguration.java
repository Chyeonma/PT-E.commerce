package vn.ptecommerce.order.config;

import java.time.Clock;
import java.time.Duration;
import java.util.function.BiConsumer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import vn.ptecommerce.order.application.OrderSettings;
import vn.ptecommerce.order.domain.OrderState;
import vn.ptecommerce.order.infrastructure.DemoEvents;
import vn.ptecommerce.order.infrastructure.http.GatewayOrderClients;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(OrderSettings.class)
class OrderConfiguration {
    @Bean
    GatewayOrderClients gatewayOrderClients(@Value("${gateway.url}") String url,
                                            @Value("${gateway.timeout-ms}") int timeoutMs) {
        return new GatewayOrderClients(url, Duration.ofMillis(timeoutMs));
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    BiConsumer<String, OrderState> orderEvents(String instanceId) {
        return DemoEvents.publisher(instanceId);
    }

    @Bean
    ThreadPoolTaskScheduler taskScheduler() {
        // Phục hồi đơn có thể mất nhiều giây. Heartbeat của Registry cần chạy độc lập.
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(2);
        return scheduler;
    }
}
