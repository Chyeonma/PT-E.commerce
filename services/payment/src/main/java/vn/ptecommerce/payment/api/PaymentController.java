package vn.ptecommerce.payment.api;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vn.ptecommerce.payment.application.PaymentService;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore.LedgerEntry;

@RestController
public class PaymentController {
    private final PaymentService service;
    private final String instanceId;

    public PaymentController(PaymentService service, String instanceId) {
        this.service = service;
        this.instanceId = instanceId;
    }

    @GetMapping("/health")
    public Map<String, String> health() {
        return Map.of("status", "ok", "instanceId", instanceId);
    }

    @PostMapping("/payments")
    public ResponseEntity<?> charge(@RequestHeader("Idempotency-Key") String key,
                                    @Valid @RequestBody ChargeRequest body, HttpServletRequest request)
            throws InterruptedException {
        var result = service.charge(key, body.toCommand());
        if (result.dropResponse()) {
            ((Runnable) request.getAttribute(LostResponseConfiguration.DROP)).run();
            return null;
        }

        var payment = PaymentResponse.from(result.payment());
        boolean declined = payment.status() == PaymentStatus.FAILED;
        var response = ResponseEntity.status(declined ? 402 : 201);
        if (result.replayed()) response.header("Idempotent-Replayed", "true");
        if (declined) {
            return response.body(new Decline("payment_declined", payment.failureCode(),
                    payment, request.getHeader("X-Request-Id")));
        }
        return response.body(payment);
    }

    @GetMapping("/payments/{paymentId}")
    public PaymentResponse get(@PathVariable String paymentId) {
        return PaymentResponse.from(service.get(paymentId));
    }

    @GetMapping("/payments")
    public Payments list(@RequestParam(required = false) String orderId) {
        return new Payments(orderId, service.listByOrder(orderId).stream().map(PaymentResponse::from).toList());
    }

    @PostMapping("/payments/{paymentId}/refund")
    public PaymentResponse refund(@PathVariable String paymentId) {
        return PaymentResponse.from(service.refund(paymentId));
    }

    @GetMapping("/payments/_ledger")
    public Ledger ledger(@RequestParam(required = false) String orderId) {
        List<LedgerEntry> entries = service.ledgerFor(orderId);
        long charges = entries.stream().filter(e -> e.kind().equals("charge")).count();
        long refunds = entries.stream().filter(e -> e.kind().equals("refund")).count();
        return new Ledger(orderId, entries, charges, refunds);
    }

    record Payments(String orderId, List<PaymentResponse> payments) {}
    record Decline(String error, String message, PaymentResponse payment, String requestId) {}
    record Ledger(String orderId, List<LedgerEntry> entries, long charges, long refunds) {}
}
