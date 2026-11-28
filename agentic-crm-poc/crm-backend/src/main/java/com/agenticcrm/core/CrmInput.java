package com.agenticcrm.core;

import java.util.regex.Pattern;

final class CrmInput {
    private static final Pattern WHITESPACE = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);
    private static final Pattern MOBILE_INPUT = Pattern.compile("\\+?[0-9 ()-]+");
    private static final Pattern MOBILE_DIGITS = Pattern.compile("[0-9]{7,15}");

    private CrmInput() {}

    static String normalizeName(String name) {
        return WHITESPACE.matcher(name).replaceAll(" ").strip();
    }

    static String mobileDigits(String value) {
        if (!MOBILE_INPUT.matcher(value).matches()) {
            return null;
        }
        String digits = value.replaceAll("[^0-9]", "");
        return MOBILE_DIGITS.matcher(digits).matches() ? digits : null;
    }
}
