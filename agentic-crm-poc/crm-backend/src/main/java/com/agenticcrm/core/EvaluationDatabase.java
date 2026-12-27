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
class EvaluationDatabase {
    private final HikariDataSource pool;
    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    EvaluationDatabase(@Value("${CRM_EVAL_DB_URL:}") String url,
            @Value("${CRM_EVAL_DB_USER:}") String user,
            @Value("${CRM_EVAL_DB_PASSWORD:}") String password,
            @Value("${spring.datasource.username}") String coreUser) {
        if (url.isBlank() && user.isBlank() && password.isBlank()) {
            pool = null; jdbc = null; transaction = null; return;
        }
        if (url.isBlank() || user.isBlank() || password.isBlank() || user.equals(coreUser))
            throw new IllegalStateException("Evaluation reads require a separate database login and connection.");
        var config = new HikariConfig();
        config.setPoolName("EvaluationReadPool"); config.setJdbcUrl(url); config.setUsername(user); config.setPassword(password);
        config.setMaximumPoolSize(2); config.setMinimumIdle(0); config.setConnectionTimeout(2000);
        config.setValidationTimeout(1000); config.setInitializationFailTimeout(-1); config.setReadOnly(true);
        pool = new HikariDataSource(config); jdbc = new NamedParameterJdbcTemplate(pool);
        var manager = new DataSourceTransactionManager(pool); manager.setEnforceReadOnly(true);
        transaction = new TransactionTemplate(manager); transaction.setReadOnly(true);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ); transaction.setTimeout(5);
    }

    <T> T read(Function<NamedParameterJdbcTemplate, T> action) {
        if (transaction == null) throw unavailable();
        return transaction.execute(status -> {
            Boolean restricted = jdbc.getJdbcTemplate().queryForObject("""
                SELECT has_table_privilege(current_user,'poc3_eval.analytics_batches','SELECT')
                AND has_table_privilege(current_user,'poc3_eval.analytics_trials','SELECT')
                AND NOT has_table_privilege(current_user,'poc3_eval.analytics_batches','INSERT,UPDATE,DELETE')
                AND NOT has_table_privilege(current_user,'poc3_eval.analytics_trials','INSERT,UPDATE,DELETE')
                AND NOT has_table_privilege(current_user,'public.customers','SELECT')
                AND NOT has_table_privilege(current_user,'public.billing_accounts','SELECT')
                """, Boolean.class);
            if (!Boolean.TRUE.equals(restricted)) throw unavailable();
            return action.apply(jdbc);
        });
    }

    static CrmRequests.RequestFailure unavailable() {
        return CrmRequests.failure(HttpStatus.SERVICE_UNAVAILABLE, "EVALUATION_UNAVAILABLE",
                "The evaluation archive is unavailable. Configure its restricted read connection and import verified records.");
    }

    @PreDestroy void close() { if (pool != null) pool.close(); }
}
