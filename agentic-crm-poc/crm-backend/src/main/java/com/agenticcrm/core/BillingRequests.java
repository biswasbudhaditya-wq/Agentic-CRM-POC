package com.agenticcrm.core;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.function.Supplier;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionException;

@Component
class BillingRequests {
    private static final Logger LOG = LoggerFactory.getLogger(BillingRequests.class);
    private static final String STEP_HEADER = "X-Investigation-Step-Id";
    private final byte[] token;

    BillingRequests(@Value("${CRM_BILLING_READ_TOKEN:}") String billingToken,
            @Value("${CRM_TOOL_TOKEN:}") String toolToken,
            @Value("${CRM_TRUSTED_ACTION_TOKEN:}") String trustedToken) {
        if (!billingToken.isBlank() && (billingToken.equals(toolToken) || billingToken.equals(trustedToken))) {
            throw new IllegalStateException("The billing service credential must be distinct.");
        }
        token = billingToken.isBlank() ? new byte[0] : billingToken.getBytes(StandardCharsets.UTF_8);
    }

    ResponseEntity<?> handle(HttpServletRequest request, String operation, Supplier<?> read) {
        String correlation = CorrelationIds.resolve(request.getHeader(CorrelationIds.HEADER));
        String step = CorrelationIds.resolve(request.getHeader(STEP_HEADER));
        long started = System.nanoTime();
        HttpStatus status = HttpStatus.OK;
        String outcome = "OK";
        Object body;
        try {
            if (token.length == 0 || !MessageDigest.isEqual(token, CrmRequests.bearer(request.getHeader(HttpHeaders.AUTHORIZATION)))) {
                throw CrmRequests.failure(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "A valid service credential is required.");
            }
            CrmRequests.requireSession(request.getHeader(CrmRequests.SESSION_HEADER));
            body = read.get();
        } catch (BillingFailure failure) {
            status = failure.status;
            outcome = failure.code;
            body = error(outcome, failure.getMessage(), correlation, failure.reason);
        } catch (CrmRequests.RequestFailure failure) {
            status = failure.status();
            outcome = failure.code();
            if ("VALIDATION_FAILED".equals(outcome)) {
                status = HttpStatus.BAD_REQUEST;
                outcome = "INVALID_REQUEST";
            }
            body = error(outcome, failure.getMessage(), correlation, null);
        } catch (DataAccessException | TransactionException failure) {
            var database = CrmRequests.databaseFailure(failure);
            status = database.status();
            outcome = database.code();
            body = error(outcome, database.message(), correlation, null);
        }
        LOG.info("operation={} correlationId={} stepId={} outcome={} durationMs={}", operation, correlation, step,
                outcome, (System.nanoTime() - started) / 1_000_000);
        return ResponseEntity.status(status).header(CorrelationIds.HEADER, correlation).header(STEP_HEADER, step).body(body);
    }

    private static Object error(String code, String message, String correlation, String reason) {
        return reason == null ? new ErrorBody(code, message, correlation)
                : new ComparisonError(code, message, correlation, reason);
    }

    record ErrorBody(String code, String message, String correlationId) {}

    record ComparisonError(String code, String message, String correlationId, String reason) {}

    static final class BillingFailure extends RuntimeException {
        private final HttpStatus status;
        private final String code;
        private final String reason;

        BillingFailure(HttpStatus status, String code, String message, String reason) {
            super(message);
            this.status = status;
            this.code = code;
            this.reason = reason;
        }
    }
}
