package vn.ptecommerce.payment.config;

import java.util.function.BiConsumer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import vn.ptecommerce.payment.domain.PaymentProcessor;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.infrastructure.DemoEvents;
import vn.ptecommerce.payment.infrastructure.processor.SimulatedPaymentProcessor;

@Configuration(proxyBeanMethods = false)
class PaymentConfiguration {
    @Bean
    PaymentProcessor processor(@Value("${payment.processing-ms}") long delayMs,
                               @Value("${payment.enable-faults}") String faults) {
        if (delayMs < 0) throw new IllegalArgumentException("payment.processing-ms must be non-negative");
        return new SimulatedPaymentProcessor(delayMs, "1".equals(faults));
    }

    @Bean
    BiConsumer<String, PaymentStatus> paymentEvents(String instanceId) {
        return DemoEvents.publisher(instanceId);
    }
}
