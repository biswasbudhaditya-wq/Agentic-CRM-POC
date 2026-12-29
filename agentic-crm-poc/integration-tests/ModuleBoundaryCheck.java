package com.agenticcrm.core;

import java.lang.reflect.InvocationTargetException;
import java.sql.Connection;
import java.sql.SQLException;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.interceptor.TransactionInterceptor;

/** Exercise actual Spring transaction interception; task APIs must fail before SQL outside the coordinator. */
public final class ModuleBoundaryCheck {
    public static void main(String[] args) throws Exception {
        var source = new DriverManagerDataSource() {
            @Override public Connection getConnection() throws SQLException {
                throw new AssertionError("Internal operation attempted an independent database transaction");
            }
        };
        var manager = new DataSourceTransactionManager(source);
        Object[] targets = {new ResourceInventory(null),new SyntheticBillingSetup(null),
                new SyntheticServiceSetup(null,null),new ProductInventoryActivation(null)};
        int rejected = 0;
        for (Object target : targets) {
            var factory = new ProxyFactory(target);
            factory.setProxyTargetClass(true);
            var interceptor = new TransactionInterceptor();
            interceptor.setTransactionManager(manager);
            interceptor.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
            factory.addAdvice(interceptor);
            Object proxy = factory.getProxy();
            for (var method : target.getClass().getDeclaredMethods()) {
                var transaction = method.getAnnotation(Transactional.class);
                if (transaction == null || transaction.propagation() != Propagation.MANDATORY) continue;
                Object[] arguments = new Object[method.getParameterCount()];
                for (int i=0;i<arguments.length;i++) if (method.getParameterTypes()[i] == int.class) arguments[i]=0;
                try {
                    method.invoke(proxy,arguments);
                    throw new AssertionError("Expected mandatory-transaction rejection: " + method);
                } catch (InvocationTargetException failure) {
                    if (!(failure.getCause() instanceof IllegalTransactionStateException)) throw failure;
                    rejected++;
                }
            }
        }
        if (rejected != 15) throw new AssertionError("Expected 15 internal task boundaries, got " + rejected);
        System.out.println("PASS: 15 Spring-proxied domain operations reject independent invocation before SQL.");
    }
}
