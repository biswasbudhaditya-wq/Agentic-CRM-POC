package com.agenticcrm.core;

import java.util.UUID;

final class CorrelationIds {
    static final String HEADER = "X-Correlation-Id";

    private CorrelationIds() {
    }

    static String resolve(String candidate) {
        if (candidate != null && candidate.length() == 36) {
            try {
                return UUID.fromString(candidate).toString();
            } catch (IllegalArgumentException ignored) {
                // Generate a fresh trace ID for malformed input.
            }
        }
        return UUID.randomUUID().toString();
    }
}
