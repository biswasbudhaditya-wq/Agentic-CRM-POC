package com.agenticcrm.core;

import java.util.function.Function;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Component
class BillingDatabase {
    private final HikariDataSource pool;
    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    BillingDatabase(@Value("${CRM_BILLING_DB_URL:}") String url,
            @Value("${CRM_BILLING_DB_USER:}") String user,
            @Value("${CRM_BILLING_DB_PASSWORD:}") String password,
            @Value("${CRM_BILLING_READ_TOKEN:}") String token,
            @Value("${spring.datasource.username}") String coreUser) {
        if (token.isBlank()) {
            pool = null;
            jdbc = null;
            transaction = null;
            return;
        }
        if (url.isBlank() || user.isBlank() || password.isBlank() || user.equals(coreUser)) {
            throw new IllegalStateException("Billing requires a separate configured database login and connection.");
        }
        HikariConfig config = new HikariConfig();
        config.setPoolName("BillingReadPool");
        config.setJdbcUrl(url);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(4);
        config.setMinimumIdle(0);
        config.setConnectionTimeout(2000);
        config.setValidationTimeout(1000);
        config.setInitializationFailTimeout(-1);
        config.setReadOnly(true);
        pool = new HikariDataSource(config);
        jdbc = new NamedParameterJdbcTemplate(pool);
        var manager = new DataSourceTransactionManager(pool);
        manager.setEnforceReadOnly(true);
        transaction = new TransactionTemplate(manager);
        transaction.setReadOnly(true);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        transaction.setTimeout(3);
    }

    <T> T read(Function<NamedParameterJdbcTemplate, T> query) {
        if (transaction == null) {
            throw CrmRequests.failure(HttpStatus.SERVICE_UNAVAILABLE, "DATABASE_UNAVAILABLE",
                    "The billing database connection is unavailable.");
        }
        return transaction.execute(status -> query.apply(jdbc));
    }

    @PreDestroy
    void close() {
        if (pool != null) {
            pool.close();
        }
    }
}
