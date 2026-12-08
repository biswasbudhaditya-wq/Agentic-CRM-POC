package com.agenticcrm.core;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.SQLException;
import java.sql.SQLNonTransientConnectionException;
import java.sql.SQLTimeoutException;
import java.sql.SQLTransientConnectionException;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.TransactionTimedOutException;

@Component
class CrmRequests {
    static final String SESSION_HEADER = "X-CSR-Session";
    private static final String BEARER_PREFIX = "Bearer ";
    private final byte[] toolToken;
    private final byte[] trustedToken;

    CrmRequests(@Value("${CRM_TOOL_TOKEN:}") String toolToken,
            @Value("${CRM_TRUSTED_ACTION_TOKEN:}") String trustedToken) {
        this.toolToken = toolToken.getBytes(StandardCharsets.UTF_8);
        this.trustedToken = trustedToken.getBytes(StandardCharsets.UTF_8);
    }

    ResponseEntity<?> handle(String authorization, String session, String requestCorrelationId,
            boolean trustedAction, Function<Context, ?> operation) {
        String correlationId = CorrelationIds.resolve(requestCorrelationId);
        try {
            authorize(authorization, session, trustedAction);
            Object result = operation.apply(new Context(session, correlationId));
            if (result instanceof ResponseEntity<?> response) {
                return ResponseEntity.status(response.getStatusCode()).headers(response.getHeaders())
                        .header(CorrelationIds.HEADER, correlationId).body(response.getBody());
            }
            return ResponseEntity.ok().header(CorrelationIds.HEADER, correlationId).body(result);
        } catch (RequestFailure failure) {
            return error(failure.status, failure.code, failure.getMessage(), correlationId, failure.fields);
        } catch (DataAccessException | TransactionException failure) {
            DatabaseFailure databaseFailure = databaseFailure(failure);
            return error(databaseFailure.status(), databaseFailure.code(), databaseFailure.message(),
                    correlationId, List.of());
        }
    }

    static DatabaseFailure databaseFailure(Exception failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof CannotGetJdbcConnectionException
                    || cause instanceof QueryTimeoutException
                    || cause instanceof TransactionTimedOutException
                    || cause instanceof SQLTransientConnectionException
                    || cause instanceof SQLNonTransientConnectionException
                    || cause instanceof SQLTimeoutException) {
                return DatabaseFailure.UNAVAILABLE;
            }
            if (cause instanceof SQLException sql) {
                String state = sql.getSQLState();
                if (state != null && (state.startsWith("08") || state.startsWith("28")
                        || state.equals("57P01") || state.equals("57P02")
                        || state.equals("57P03") || state.equals("53300") || state.equals("57014"))) {
                    return DatabaseFailure.UNAVAILABLE;
                }
            }
        }
        return DatabaseFailure.UNEXPECTED;
    }

    enum DatabaseFailure {
        UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "DATABASE_UNAVAILABLE",
                "Core CRM could not reach the database or complete the operation in time."),
        UNEXPECTED(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR",
                "Core CRM could not complete the operation.");

        private final HttpStatus status;
        private final String code;
        private final String message;

        DatabaseFailure(HttpStatus status, String code, String message) {
            this.status = status;
            this.code = code;
            this.message = message;
        }

        HttpStatus status() { return status; }
        String code() { return code; }
        String message() { return message; }
    }

    private void authorize(String header, String session, boolean trustedAction) {
        byte[] credential = bearer(header);
        boolean ordinary = toolToken.length != 0 && MessageDigest.isEqual(toolToken, credential);
        boolean trusted = trustedToken.length != 0 && !MessageDigest.isEqual(toolToken, trustedToken)
                && MessageDigest.isEqual(trustedToken, credential);
        if (!ordinary && !trusted) {
            throw failure(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "A valid service credential is required.");
        }
        if (trustedAction != trusted) {
            throw failure(HttpStatus.FORBIDDEN, "FORBIDDEN", "The service credential cannot perform this action.");
        }
        requireSession(session);
    }

    static byte[] bearer(String header) {
        return header != null && header.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length())
                ? header.substring(BEARER_PREFIX.length()).getBytes(StandardCharsets.UTF_8) : new byte[0];
    }

    static void requireSession(String session) {
        if (session == null || session.isBlank() || session.length() > 128
                || session.chars().anyMatch(Character::isISOControl)) {
            throw failure(HttpStatus.UNAUTHORIZED, "SESSION_REQUIRED", "A valid CSR session is required.");
        }
    }

    static UUID uuid(String value, String field) {
        if (value == null) {
            throw invalidRequest(field, "Supply a valid UUID.");
        }
        try {
            UUID parsed = UUID.fromString(value);
            if (parsed.toString().equalsIgnoreCase(value)) {
                return parsed;
            }
        } catch (IllegalArgumentException invalid) {
            // Represent malformed IDs as structured request failures.
        }
        throw invalidRequest(field, "Supply a valid UUID.");
    }

    static ResponseEntity<ErrorBody> error(HttpStatus status, String code, String message,
            String correlationId, List<FieldError> fields) {
        return ResponseEntity.status(status).header(CorrelationIds.HEADER, correlationId)
                .body(new ErrorBody(code, message, correlationId, fields));
    }

    static RequestFailure failure(HttpStatus status, String code, String message) {
        return new RequestFailure(status, code, message, List.of());
    }

    static RequestFailure invalidRequest(String field, String message) {
        return new RequestFailure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message,
                List.of(new FieldError(field, "INVALID_VALUE", message)));
    }

    static RequestFailure validationFailure(String field, String code, String message) {
        return new RequestFailure(HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_FAILED", message,
                List.of(new FieldError(field, code, message)));
    }

    record Context(String session, String correlationId) {}

    record FieldError(String field, String code, String message) {}

    record ErrorBody(String code, String message, String correlationId, List<FieldError> fieldErrors) {}

    static final class RequestFailure extends RuntimeException {
        private final HttpStatus status;
        private final String code;
        private final List<FieldError> fields;

        RequestFailure(HttpStatus status, String code, String message, List<FieldError> fields) {
            super(message);
            this.status = status;
            this.code = code;
            this.fields = fields;
        }
        HttpStatus status() { return status; }
        String code() { return code; }
    }
}
