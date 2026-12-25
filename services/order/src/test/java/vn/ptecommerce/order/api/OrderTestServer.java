package vn.ptecommerce.order.api;

import org.springframework.boot.Banner;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.annotation.Import;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.infrastructure.json.Json;

/** Exercise the production MVC layer on a loopback port with the test's shared store. */
final class OrderTestServer implements AutoCloseable {
    @EnableAutoConfiguration(exclude = DataSourceAutoConfiguration.class)
    @Import({OrderController.class, ApiAdvice.class, Json.class})
    static class WebApp {}

    private final ServletWebServerApplicationContext context;

    OrderTestServer(OrderOrchestrator service, String instanceId) {
        context = (ServletWebServerApplicationContext) new SpringApplicationBuilder(WebApp.class)
                .bannerMode(Banner.Mode.OFF)
                .logStartupInfo(false)
                .registerShutdownHook(false)
                .initializers(ctx -> {
                    ctx.getBeanFactory().registerSingleton("instanceId", instanceId);
                    ctx.getBeanFactory().registerSingleton("service", service);
                })
                .run("--server.address=127.0.0.1", "--server.port=0", "--logging.level.root=OFF",
                        "--spring.main.lazy-initialization=false", "--spring.jmx.enabled=false");
    }

    int port() {
        return context.getWebServer().getPort();
    }

    @Override
    public void close() {
        context.close();
    }
}
