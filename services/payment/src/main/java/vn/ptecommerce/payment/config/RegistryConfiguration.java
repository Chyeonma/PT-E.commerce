package vn.ptecommerce.payment.config;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.net.InetAddress;
import java.net.SocketException;
import java.net.UnknownHostException;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.validation.annotation.Validated;
import vn.ptecommerce.payment.infrastructure.discovery.RegistryClient;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(RegistryConfiguration.Settings.class)
class RegistryConfiguration {
    @Validated
    @ConfigurationProperties("registry")
    record Settings(String url, String host, String instanceId, @Min(1) @Max(300) int ttlSeconds) {}

    @Bean
    String instanceId(Settings settings) throws UnknownHostException {
        return settings.instanceId().isBlank()
                ? "payment-service-" + InetAddress.getLocalHost().getHostName()
                : settings.instanceId();
    }

    @Bean
    RegistryClient registryClient(Settings settings, String instanceId) throws SocketException {
        return new RegistryClient(settings.url(), "payment-service", instanceId, settings.host(), settings.ttlSeconds());
    }
}
