package vn.ptecommerce.payment.api;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Type;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;
import vn.ptecommerce.payment.application.PaymentException;

@RestControllerAdvice
public class ApiAdvice extends RequestBodyAdviceAdapter {
    private static final Logger log = LoggerFactory.getLogger(ApiAdvice.class);
    private static final int MAX_BODY_BYTES = 1024 * 1024;
    private final String instanceId;

    public ApiAdvice(String instanceId) {
        this.instanceId = instanceId;
    }

    @ModelAttribute
    void identify(HttpServletResponse response) {
        response.setHeader("X-Instance-Id", instanceId);
    }

    @Override
    public boolean supports(MethodParameter parameter, Type type, Class<? extends HttpMessageConverter<?>> converter) {
        return type == ChargeRequest.class;
    }

    // Đọc tối đa 1 MiB + 1 byte để phát hiện cả yêu cầu thiếu Content-Length.
    @Override
    public HttpInputMessage beforeBodyRead(HttpInputMessage input, MethodParameter parameter,
            Type type, Class<? extends HttpMessageConverter<?>> converter) throws IOException {
        byte[] bytes = input.getBody().readNBytes(MAX_BODY_BYTES + 1);
        if (bytes.length > MAX_BODY_BYTES) throw new BodyTooLarge();
        return new HttpInputMessage() {
            @Override public InputStream getBody() { return new ByteArrayInputStream(bytes); }
            @Override public HttpHeaders getHeaders() { return input.getHeaders(); }
        };
    }

    private static class BodyTooLarge extends RuntimeException {}

    @ExceptionHandler
    ResponseEntity<?> paymentError(PaymentException error, HttpServletRequest request, HttpServletResponse response) {
        int status = switch (error.code()) {
            case INVALID_REQUEST, IDEMPOTENCY_KEY_REQUIRED -> 400;
            case IDEMPOTENCY_KEY_MISMATCH -> 422;
            case IDEMPOTENCY_IN_PROGRESS, NOT_REFUNDABLE, PAYMENT_WINDOW_EXPIRED -> 409;
            case NOT_FOUND -> 404;
        };
        String code = error.code() == PaymentException.Code.INVALID_REQUEST
                ? "bad_request" : error.code().name().toLowerCase(Locale.ROOT);
        var body = errorBody(request, code, error.getMessage());
        if (error.paymentId() != null) body.put("paymentId", error.paymentId());
        if (error.payment() != null) body.put("payment", PaymentResponse.from(error.payment()));
        if (error.code() == PaymentException.Code.IDEMPOTENCY_IN_PROGRESS) response.setHeader("Retry-After", "1");
        return ResponseEntity.status(status).header("X-Instance-Id", instanceId).body(body);
    }

    @ExceptionHandler(MissingRequestHeaderException.class)
    ResponseEntity<?> missingKey(HttpServletRequest request) {
        return error(request, 400, "idempotency_key_required", "Idempotency-Key header is required");
    }

    @ExceptionHandler(BodyTooLarge.class)
    ResponseEntity<?> tooLarge(HttpServletRequest request) {
        return error(request, 413, "bad_request", "body too large");
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentNotValidException.class,
            HttpMediaTypeNotSupportedException.class})
    ResponseEntity<?> invalidBody(HttpServletRequest request) {
        return error(request, 400, "bad_request", "invalid JSON body");
    }

    @ExceptionHandler({NoHandlerFoundException.class, HttpRequestMethodNotSupportedException.class})
    ResponseEntity<?> unknownPath(HttpServletRequest request) {
        return error(request, 404, "not_found", "unknown path");
    }

    @ExceptionHandler(InterruptedException.class)
    ResponseEntity<?> interrupted(HttpServletRequest request) {
        Thread.currentThread().interrupt();
        return error(request, 503, "service_unavailable", "request interrupted");
    }

    @ExceptionHandler
    ResponseEntity<?> unexpected(Exception failure, HttpServletRequest request) {
        log.error("Request failed", failure);
        return error(request, 500, "internal_error", "internal server error");
    }

    private ResponseEntity<?> error(HttpServletRequest request, int status, String code, String message) {
        return ResponseEntity.status(status).header("X-Instance-Id", instanceId).body(errorBody(request, code, message));
    }

    private Map<String, Object> errorBody(HttpServletRequest request, String code, String message) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", code);
        body.put("message", message);
        body.put("requestId", request.getHeader("X-Request-Id"));
        return body;
    }
}
