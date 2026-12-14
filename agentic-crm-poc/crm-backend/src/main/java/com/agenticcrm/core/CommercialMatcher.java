package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.JsonNode;

@Service
class CommercialMatcher {
    private static final int MAX_COMPLETE = 5000;
    private final CatalogService catalog;
    private final CommercialPricing pricing;
    private final NamedParameterJdbcTemplate jdbc;

    CommercialMatcher(CatalogService catalog, CommercialPricing pricing, NamedParameterJdbcTemplate jdbc) {
        this.catalog = catalog;
        this.pricing = pricing;
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public MatchResult match(MatchInput.Request request) {
        String current = catalog.list(new CatalogService.Filter(null, null, "ACTIVE", null, null,
                null, 1, null)).catalogRevision();
        if (!current.equals(request.catalogRevision())) {
            throw failure(HttpStatus.CONFLICT, "CATALOG_CHANGED", "The published catalog revision has changed.");
        }
        String type = jdbc.query("""
                SELECT b.account_type FROM customers c JOIN billing_accounts b ON b.customer_id=c.id
                WHERE c.id=:customer AND b.id=:account AND c.status='ACTIVE' AND b.status='ACTIVE'
                """, Map.of("customer", request.customerId(), "account", request.accountId()),
                (row, index) -> row.getString(1)).stream().findFirst().orElseThrow(() ->
                failure(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "An active account was not found for this customer."));
        MatchInput.Needs needs = request.needs();
        String question = MatchInput.clarification(needs);
        if (question != null) return new MatchResult("NEEDS_CLARIFICATION", current, needs.version(),
                List.of(), List.of(), question);
        if (!type.equals(needs.connectionType())) return noMatch(current, needs.version(), "ACCOUNT_TYPE_MISMATCH");

        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        List<CatalogService.Offering> parents = offerings("SUBSCRIPTION", type, current, today);
        List<CatalogService.Offering> bases = offerings("BASE_PLAN", type, current, today);
        CatalogService.Offering parent = parents.stream().filter(o -> !has(o.characteristics(), "familyGroupRef"))
                .findFirst().orElse(null);
        if (parent == null) return noMatch(current, needs.version(), "NO_PARENT_OFFERING");
        List<List<LineOption>> choices = new ArrayList<>();
        for (MatchInput.Line need : needs.lines()) {
            List<LineOption> lineChoices = new ArrayList<>();
            for (CatalogService.Offering base : bases) {
                if (has(base.characteristics(), "familyGroupRef")) continue;
                List<CatalogService.CompatibleAddon> addons = catalog.addons(base.id(), current).items();
                int combinations = 1 << addons.size();
                for (int mask = 0; mask < combinations; mask++) {
                    List<CatalogService.Offering> selected = new ArrayList<>();
                    int dataAddons = 0;
                    for (int n = 0; n < addons.size(); n++) {
                        if ((mask & (1 << n)) == 0) continue;
                        CatalogService.Offering addon = addons.get(n).offering();
                        selected.add(addon);
                        if ("DATA".equals(text(addon.characteristics(), "addonCategory"))) dataAddons++;
                    }
                    if (selected.size() > 3 || dataAddons > 1) continue;
                    BigDecimal recurring = gross(base, type, "RECURRING");
                    BigDecimal first = recurring.add(gross(parent, type, "ONE_TIME"));
                    for (CatalogService.Offering addon : selected) {
                        recurring = recurring.add(gross(addon, type, "RECURRING"));
                        first = first.add(gross(addon, type, "RECURRING")).add(gross(addon, type, "ONE_TIME"));
                    }
                    LineOption option = new LineOption(need.lineKey(), base, List.copyOf(selected),
                            data(base, selected), ott(base, selected), roaming(base, selected), recurring, first);
                    if (satisfiesHard(need, option)) lineChoices.add(option);
                }
            }
            choices.add(List.copyOf(lineChoices));
        }
        Search search = new Search();
        boolean individualWithinBound = !needs.budget().hard() || choices.stream().map(options -> options.stream()
                .map(option -> "RECURRING".equals(needs.budget().basis()) ? option.recurring() : option.firstPeriod())
                .min(BigDecimal::compareTo).orElse(needs.budget().amount().add(BigDecimal.ONE)))
                .reduce(BigDecimal.ZERO, BigDecimal::add).compareTo(needs.budget().amount()) <= 0;
        if (individualWithinBound && choices.stream().noneMatch(List::isEmpty)) {
            enumerate(request, parent, choices, 0, new ArrayList<>(), search);
        }
        if (Boolean.TRUE.equals(needs.allowSharedData()) && needs.lines().size() >= 3) {
            family(request, parent, parents, bases, search);
        }
        if (search.limitReached) return new MatchResult("LIMIT_REACHED", current, needs.version(), List.of(),
                List.of("Search exceeded 5,000 complete configurations; no optimal claim was made."), null);
        if (search.candidates.isEmpty()) return noMatch(current, needs.version(), "NO_ELIGIBLE_CONFIGURATION_WITHIN_BUDGET");
        search.candidates.sort(Comparator.comparingInt(Scored::unmetCount)
                .thenComparing(Scored::basisCost).thenComparing(Scored::otherCost)
                .thenComparingInt(Scored::excessData).thenComparing(Scored::stableKey));
        List<Candidate> result = new ArrayList<>();
        for (Scored scored : search.candidates) {
            if (result.size() == 3) break;
            Candidate candidate = scored.candidate();
            if (result.stream().anyMatch(existing -> existing.price().recurringTotal().equals(
                    candidate.price().recurringTotal()) && existing.price().firstPeriodTotal().equals(
                    candidate.price().firstPeriodTotal()) && existing.verifiedBenefits().equals(candidate.verifiedBenefits()))) {
                continue;
            }
            result.add(new Candidate(candidate.candidateRef(), result.size() + 1, candidate.configuration(),
                    candidate.price(), candidate.verifiedBenefits(), candidate.unmetPreferences(), candidate.label()));
        }
        return new MatchResult("MATCHED", current, needs.version(), List.copyOf(result), List.of(), null);
    }

    private void enumerate(MatchInput.Request request, CatalogService.Offering parent,
            List<List<LineOption>> choices, int index, List<LineOption> selected, Search search) {
        if (search.limitReached) return;
        if (index == choices.size()) {
            evaluate(request, parent, selected, null, search);
            return;
        }
        for (LineOption option : choices.get(index)) {
            selected.add(option);
            enumerate(request, parent, choices, index + 1, selected, search);
            selected.remove(selected.size() - 1);
            if (search.limitReached) return;
        }
    }

    private void family(MatchInput.Request request, CatalogService.Offering parent,
            List<CatalogService.Offering> parents, List<CatalogService.Offering> bases, Search search) {
        MatchInput.Needs needs = request.needs();
        if (Boolean.TRUE.equals(needs.guaranteedLineQuotaRequired())
                || needs.lines().stream().anyMatch(line -> line.budget() != null)) return;
        for (CatalogService.Offering group : parents) {
            if (!group.offeringRef().startsWith("FAMILY-")
                    || integer(group.characteristics(), "familyLineCount") != needs.lines().size()) continue;
            List<CatalogService.Offering> groupBases = bases.stream()
                    .filter(base -> group.offeringRef().equals(text(base.characteristics(), "familyGroupRef"))).toList();
            CatalogService.Offering primary = groupBases.stream()
                    .filter(base -> "PRIMARY".equals(text(base.characteristics(), "familyMemberRole")))
                    .findFirst().orElse(null);
            CatalogService.Offering member = groupBases.stream()
                    .filter(base -> "MEMBER".equals(text(base.characteristics(), "familyMemberRole")))
                    .findFirst().orElse(null);
            if (primary == null || member == null) continue;
            int pool = integer(group.characteristics(), "familySharedDataGb");
            int required = needs.lines().stream().filter(line -> line.dataGb().hard())
                    .mapToInt(line -> line.dataGb().value()).sum();
            if (required > pool) continue;
            for (int primaryIndex = 0; primaryIndex < needs.lines().size(); primaryIndex++) {
                List<LineOption> selected = new ArrayList<>();
                boolean eligible = true;
                for (int i = 0; i < needs.lines().size(); i++) {
                    CatalogService.Offering base = i == primaryIndex ? primary : member;
                    LineOption option = new LineOption(needs.lines().get(i).lineKey(), base, List.of(),
                            pool, ott(base, List.of()), false, BigDecimal.ZERO, BigDecimal.ZERO);
                    if (!satisfiesHard(needs.lines().get(i), option)) eligible = false;
                    selected.add(option);
                }
                if (eligible) evaluate(request, parent, selected, group.offeringRef(), search);
                if (search.limitReached) return;
            }
        }
    }

    private void evaluate(MatchInput.Request request, CatalogService.Offering parent,
            List<LineOption> selected, String familyRef, Search search) {
        if (++search.complete > MAX_COMPLETE) { search.limitReached = true; return; }
        List<CatalogInput.Line> lines = selected.stream().map(option -> new CatalogInput.Line(option.lineKey(),
                parent.id(), option.base().id(), option.addons().stream()
                        .map(addon -> new CatalogInput.Addon(addon.id(), 1)).toList())).toList();
        CatalogInput.Request configuration = new CatalogInput.Request(request.customerId(), request.accountId(),
                request.catalogRevision(), lines, familyRef, familyRef == null ? null : true,
                familyRef == null ? null : false);
        CatalogService.Qualification qualification = catalog.validate(configuration);
        if (!qualification.eligible()) return;
        CommercialPricing.Price price = pricing.preview(configuration).price();
        MatchInput.Needs needs = request.needs();
        BigDecimal basis = total(price, needs.budget().basis());
        if (needs.budget().hard() && basis.compareTo(needs.budget().amount()) > 0) return;
        List<String> unmet = new ArrayList<>();
        if (familyRef == null) {
            for (MatchInput.Line need : needs.lines()) {
                if (need.budget() == null) continue;
                BigDecimal lineCost = price.components().stream()
                        .filter(component -> need.lineKey().equals(component.lineKey()))
                        .filter(component -> "FIRST_PERIOD".equals(need.budget().basis())
                                || "RECURRING".equals(component.kind()))
                        .map(component -> new BigDecimal(component.grossAmount()))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
                if (lineCost.compareTo(need.budget().amount()) > 0) {
                    if (need.budget().hard()) return;
                    unmet.add(need.lineKey() + ":PREFERRED_BUDGET");
                }
            }
        }
        if (!needs.budget().hard() && basis.compareTo(needs.budget().amount()) > 0) unmet.add("PREFERRED_BUDGET");
        int excess = 0;
        List<String> benefits = new ArrayList<>();
        for (int i = 0; i < selected.size(); i++) {
            LineOption option = selected.get(i);
            MatchInput.Line need = needs.lines().get(i);
            if (familyRef == null) excess += Math.max(0, option.dataGb() - need.dataGb().value());
            if (need.dataGb() != null && !need.dataGb().hard() && option.dataGb() < need.dataGb().value()) {
                unmet.add(need.lineKey() + ":DATA");
            }
            if (need.ott() != null && !need.ott().hard() && !ottSatisfies(need.ott().value(), option.ott())) {
                unmet.add(need.lineKey() + ":OTT");
            }
            if (need.roaming() != null && need.roaming().required() && !need.roaming().hard()
                    && (!option.roaming() || need.roaming().days() > 7 || need.roaming().dataGb() > 5)) {
                unmet.add(need.lineKey() + ":ROAMING");
            }
            benefits.add(need.lineKey() + ":" + (familyRef == null ? option.dataGb() + " GB data" : "shared " + option.dataGb() + " GB pool"));
            if (!"NONE".equals(option.ott())) benefits.add(need.lineKey() + ":" + option.ott() + " OTT");
            if (option.roaming()) benefits.add(need.lineKey() + ":5 GB for 7 days in demo zone A");
        }
        Configuration dto = new Configuration(lines, familyRef, familyRef == null ? null : true,
                familyRef == null ? null : false);
        String key = price.configurationDigest();
        String label = familyRef == null ? selected.stream().map(option -> option.base().offeringRef() +
                (option.addons().isEmpty() ? "" : " + " + option.addons().stream()
                        .map(CatalogService.Offering::offeringRef).sorted().reduce((left, right) -> left + " + " + right).orElse("")))
                .reduce((left, right) -> left + " · " + right).orElse("Configuration") : familyRef;
        Candidate candidate = new Candidate("CND-" + digest(request.catalogRevision() + ":" + needs.version() + ":" + key)
                .substring(0, 16), 0, dto, price, List.copyOf(benefits), List.copyOf(unmet), label);
        search.candidates.add(new Scored(candidate, unmet.size(), basis,
                total(price, "RECURRING".equals(needs.budget().basis()) ? "FIRST_PERIOD" : "RECURRING"),
                excess, key));
    }

    private List<CatalogService.Offering> offerings(String role, String type, String revision, LocalDate today) {
        CatalogService.Page page = catalog.list(new CatalogService.Filter(type, role, "ACTIVE", today,
                revision, null, 50, null));
        if (page.nextCursor() != null) throw failure(HttpStatus.CONFLICT, "LIMIT_REACHED", "Catalog page exceeded matcher bound.");
        return page.items();
    }

    private static boolean satisfiesHard(MatchInput.Line need, LineOption option) {
        if (need.dataGb() != null && need.dataGb().hard() && option.dataGb() < need.dataGb().value()) return false;
        if (need.ott() != null && need.ott().hard() && !ottSatisfies(need.ott().value(), option.ott())) return false;
        if (need.roaming() != null && need.roaming().required() && need.roaming().hard()) {
            if (!option.roaming() || !"DEMO_A".equals(need.roaming().zone())
                    || need.roaming().days() > 7 || need.roaming().dataGb() > 5) return false;
        }
        return need.voice() == null || !need.voice().hard() || "DOMESTIC_UNLIMITED".equals(need.voice().value());
    }

    private static boolean ottSatisfies(String requested, String actual) {
        if ("NONE".equals(requested)) return "NONE".equals(actual);
        return tier(actual) >= tier(requested);
    }
    private static int tier(String value) {
        if (value == null) return 0;
        return switch (value) { case "PREMIUM" -> 2; case "BASIC" -> 1; default -> 0; };
    }
    private static int data(CatalogService.Offering base, List<CatalogService.Offering> addons) {
        return integer(base.characteristics(), "dataGb") + addons.stream()
                .mapToInt(addon -> integer(addon.characteristics(), "dataGb")).sum();
    }
    private static String ott(CatalogService.Offering base, List<CatalogService.Offering> addons) {
        String best = text(base.characteristics(), "ottTier");
        for (CatalogService.Offering addon : addons) {
            String candidate = text(addon.characteristics(), "ottTier");
            if (tier(candidate) > tier(best)) best = candidate;
        }
        return best == null ? "NONE" : best;
    }
    private static boolean roaming(CatalogService.Offering base, List<CatalogService.Offering> addons) {
        return "DEMO_A".equals(text(base.characteristics(), "roamingZone")) || addons.stream()
                .anyMatch(addon -> "DEMO_A".equals(text(addon.characteristics(), "roamingZone")));
    }
    private static BigDecimal gross(CatalogService.Offering offering, String type, String kind) {
        return offering.charges().stream().filter(charge -> type.equals(charge.applicableConnectionType())
                && kind.equals(charge.kind()))
                .map(charge -> {
                    BigDecimal net = new BigDecimal(charge.netAmount());
                    BigDecimal tax = net.multiply(BigDecimal.valueOf(charge.taxRateBps()))
                            .divide(BigDecimal.valueOf(10000), 2, java.math.RoundingMode.HALF_UP);
                    return net.add(tax);
                }).reduce(BigDecimal.ZERO, BigDecimal::add);
    }
    private static boolean has(JsonNode node, String field) { return text(node, field) != null; }
    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field); return value != null && value.isString() ? value.stringValue() : null;
    }
    private static int integer(JsonNode node, String field) {
        JsonNode value = node.get(field); return value != null && value.isInt() ? value.intValue() : 0;
    }
    private static BigDecimal total(CommercialPricing.Price price, String basis) {
        return new BigDecimal("RECURRING".equals(basis) ? price.recurringTotal() : price.firstPeriodTotal());
    }
    private static MatchResult noMatch(String revision, int version, String reason) {
        return new MatchResult("NO_MATCH", revision, version, List.of(), List.of(reason), null);
    }
    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    record Configuration(List<CatalogInput.Line> lines, String familyGroupRef,
            Boolean sharedDataAccepted, Boolean guaranteedLineQuotaRequired) {}
    record Candidate(String candidateRef, int rank, Configuration configuration, CommercialPricing.Price price,
            List<String> verifiedBenefits, List<String> unmetPreferences, String label) {}
    record MatchResult(String status, String catalogRevision, int needsVersion, List<Candidate> candidates,
            List<String> unmetCriteria, String question) {}
    private record LineOption(String lineKey, CatalogService.Offering base, List<CatalogService.Offering> addons,
            int dataGb, String ott, boolean roaming, BigDecimal recurring, BigDecimal firstPeriod) {}
    private record Scored(Candidate candidate, int unmetCount, BigDecimal basisCost,
            BigDecimal otherCost, int excessData, String stableKey) {}
    private static class Search { int complete; boolean limitReached; List<Scored> candidates = new ArrayList<>(); }
}
