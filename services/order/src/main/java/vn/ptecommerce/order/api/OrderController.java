package vn.ptecommerce.order.api;

import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.domain.OrderException;

@RestController
public class OrderController {
    private final OrderOrchestrator orchestrator;
    private final String instanceId;

    public OrderController(OrderOrchestrator orchestrator, String instanceId) {
        this.orchestrator = orchestrator;
        this.instanceId = instanceId;
    }

    @GetMapping("/health")
    public Map<String, String> health() {
        return Map.of("status", "ok", "instanceId", instanceId);
    }

    @GetMapping("/orders/{orderId}")
    public OrderResponse get(@PathVariable String orderId) {
        return OrderResponse.from(orchestrator.get(orderId));
    }

    @PostMapping("/orders")
    public ResponseEntity<OrderResponse> create(@RequestHeader("Idempotency-Key") String key,
                                                @Valid @RequestBody CreateOrderRequest body)
            throws InterruptedException {
        if (key.isBlank()) {
            throw new OrderException(OrderException.Code.IDEMPOTENCY_KEY_REQUIRED, "Idempotency-Key header is required");
        }
        var result = orchestrator.create(body.toCommand(), key);
        var order = result.order();
        int status = !order.state.isTerminal() ? 202 : result.replayed() ? 200 : 201;
        var response = ResponseEntity.status(status).header("X-Order-Id", order.orderId);
        if (result.replayed()) response.header("Idempotent-Replayed", "true");
        return response.body(OrderResponse.from(order));
    }
}
