package com.agenticcrm.core;

import java.util.Objects;
import org.springframework.util.LinkedMultiValueMap;

/** Database-free checks against the built Core parser, request error boundary and registration validator. */
public final class CustomerSearchValidationCheck {
    private static int checks;

    public static void main(String[] args) {
        for (String mobile : new String[] {"0123456789", "9909087633"}) {
            var query = query("mobile", mobile);
            equal(CustomerSearchInput.parse(query).mobile(), mobile);
        }
        for (String mobile : new String[] {null, "", "1234567", "123456789", "12345678901", "123456789012345",
                "123-456-7890", "+911234567890", " 1234567890", "1234567890 ", "１２３４５６７８９０",
                "١٢٣٤٥٦٧٨٩٠", "123456789a", "12345\u000067890", "0123456789\n", "0123456789\r\n"}) {
            var request = new CrmRequests("test-tool-token", "test-trusted-token");
            var response = request.handle("Bearer test-tool-token", "test-session", "snag001-test", false,
                    context -> CustomerSearchInput.parse(query("mobile", mobile)));
            equal(response.getStatusCode().value(), 422);
            var error = (CrmRequests.ErrorBody) response.getBody();
            equal(error.code(), "VALIDATION_FAILED");
            equal(error.fieldErrors().get(0).field(), "mobile");
            equal(error.fieldErrors().get(0).code(), "INVALID_MOBILE");
        }
        var combined = query("name", "  Priya   Sen ");
        combined.add("customerRef", " crm-000021 ");
        combined.add("mobile", "0123456789");
        var parsed = CustomerSearchInput.parse(combined);
        equal(parsed.name(), "Priya Sen");
        equal(parsed.customerRef(), "CRM-000021");
        equal(parsed.mobile(), "0123456789");
        equal(CustomerSearchInput.parse(query("name", "Priya")).mobile(), "");
        var duplicates = query("mobile", "0123456789");
        duplicates.add("mobile", "9876543210");
        rejected(duplicates, 400);
        rejected(query("phone", "0123456789"), 400);
        // SNAG-001 applies to search only; registration keeps its accepted 7–15 digit normalization.
        equal(CrmInput.mobileDigits("1234567"), "1234567");
        equal(CrmInput.mobileDigits("123456789012345"), "123456789012345");
        equal(CrmInput.mobileDigits("+91 (123) 456-7890"), "911234567890");
        equal(CrmInput.mobileDigits("123456"), null);
        equal(CrmInput.mobileDigits("1234567890123456"), null);
        System.out.println("PASS: " + checks + " Core search/error/registration assertions; no database or server used.");
    }

    private static LinkedMultiValueMap<String, String> query(String name, String value) {
        var query = new LinkedMultiValueMap<String, String>();
        query.add(name, value);
        return query;
    }

    private static void rejected(LinkedMultiValueMap<String, String> query, int status) {
        try { CustomerSearchInput.parse(query); throw new AssertionError("Expected rejection"); }
        catch (CrmRequests.RequestFailure failure) { equal(failure.status().value(), status); }
    }

    private static void equal(Object actual, Object expected) {
        if (!Objects.equals(actual, expected)) throw new AssertionError("Expected " + expected + ", got " + actual);
        checks++;
    }
}
