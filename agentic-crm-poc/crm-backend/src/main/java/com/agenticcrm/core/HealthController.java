package com.agenticcrm.core;

import java.util.Map;

import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {
    private final JdbcTemplate jdbc;

    HealthController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/api/health")
    ResponseEntity<Map<String, String>> health(
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String requestCorrelationId) {
        String correlationId = CorrelationIds.resolve(requestCorrelationId);
        try {
            jdbc.queryForObject("SELECT 1", Integer.class);
            return ResponseEntity.ok()
                    .header(CorrelationIds.HEADER, correlationId)
                    .body(Map.of("status", "UP"));
        } catch (DataAccessException failure) {
            CrmRequests.DatabaseFailure databaseFailure = CrmRequests.databaseFailure(failure);
            return ResponseEntity.status(databaseFailure.status())
                    .header(CorrelationIds.HEADER, correlationId)
                    .body(Map.of(
                            "code", databaseFailure.code(),
                            "message", databaseFailure.message(),
                            "correlationId", correlationId));
        }
    }

}
