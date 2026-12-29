package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
class DraftService {
    private final NamedParameterJdbcTemplate jdbc;
    private final CustomerQueries customers;
    private final ObjectMapper json;

    DraftService(NamedParameterJdbcTemplate jdbc, CustomerQueries customers, ObjectMapper json) {
        this.jdbc = jdbc;
        this.customers = customers;
        this.json = json;
    }

    @Transactional
    public DraftResponse create(CrmRequests.Context context, DraftInput.Attributes attributes) {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        Draft draft = validate(new Draft(UUID.randomUUID(), context.session(), 1, "INCOMPLETE", attributes,
                null, now.plus(30, ChronoUnit.MINUTES)), attributes);
        jdbc.update("""
                INSERT INTO registration_drafts
                    (id, owner_ref, full_name, mobile, email, identity_ref, address, version, state,
                     validation_result, expires_at, created_at, updated_at)
                VALUES (:id, :owner, :fullName, :mobile, :email, :identityRef, CAST(:address AS jsonb),
                        :version, :state, CAST(:validation AS jsonb), :expiresAt, :createdAt, :createdAt)
                """, parameters(draft).addValue("expiresAt", OffsetDateTime.ofInstant(draft.expiresAt(), ZoneOffset.UTC))
                        .addValue("createdAt", OffsetDateTime.ofInstant(now, ZoneOffset.UTC)));
        return draft.response();
    }

    @Transactional
    public DraftResponse read(CrmRequests.Context context, UUID id) {
        Draft draft = lockOwnedDraft(context, id);
        if (terminal(draft.state())) {
            return draft.response();
        }
        Draft updated = expired(draft) ? draft.withState("EXPIRED") : validate(draft, draft.attributes());
        if (!updated.equals(draft)) {
            save(updated);
        }
        return updated.response();
    }

    @Transactional
    public DraftResponse edit(CrmRequests.Context context, UUID id, int version, JsonNode attributes) {
        Draft draft = lockOwnedDraft(context, id);
        editable(draft, version);
        Draft updated = validate(draft, DraftInput.attributes(attributes, draft.attributes(), true));
        if (!updated.equals(draft)) {
            save(updated);
        }
        return updated.response();
    }

    @Transactional
    public DraftResponse discard(CrmRequests.Context context, UUID id, int version) {
        Draft draft = lockOwnedDraft(context, id);
        if ("COMMITTED".equals(draft.state())) {
            throw failure(HttpStatus.CONFLICT, "DRAFT_ALREADY_COMMITTED", "This registration already created a customer. It cannot be discarded.");
        }
        if ("CANCELLED".equals(draft.state()) && (version == draft.version() || version == draft.version() - 1)) {
            return draft.response();
        }
        if (version != draft.version()) {
            throw failure(HttpStatus.CONFLICT, "STALE_DRAFT", "Reload the draft before discarding it.");
        }
        Draft cancelled = new Draft(draft.id(), draft.owner(), Math.addExact(draft.version(), 1), "CANCELLED",
                draft.attributes(), new Snapshot(draft.snapshot().validation(), null), draft.expiresAt());
        save(cancelled);
        jdbc.update("""
                INSERT INTO audit_events (id, correlation_id, actor_ref, operation, outcome, draft_id)
                VALUES (:id, :trace, :actor, 'DRAFT_DISCARD', 'CANCELLED', :draft)
                """, Map.of("id", UUID.randomUUID(), "trace", context.correlationId(), "actor", context.session(), "draft", id));
        return cancelled.response();
    }

    @Transactional
    public DraftResponse review(CrmRequests.Context context, UUID id, int version, Set<UUID> candidates) {
        Draft original = lockOwnedDraft(context, id);
        editable(original, version);
        Draft draft = validate(original, original.attributes());
        Validation validation = draft.snapshot().validation();
        if ("HARD_DUPLICATE".equals(validation.duplicateStatus())) {
            throw failure(HttpStatus.CONFLICT, "DUPLICATE_IDENTITY", "This identity is already registered.");
        }
        List<UUID> current = validation.matches().stream().map(match -> match.customer().id()).toList();
        if (draft.version() != version || !candidates.equals(Set.copyOf(current))) {
            throw failure(HttpStatus.CONFLICT, "DUPLICATE_REVIEW_REQUIRED",
                    "The duplicate candidates changed. Reload the draft and review them again.");
        }
        if (draft.snapshot().review() != null) {
            return draft.response();
        }
        Review review = new Review(context.session(), version, current, Instant.now().toString());
        Validation resolved = new Validation(validation.missingFields(), validation.fieldErrors(),
                "RESOLVED", validation.matches());
        Draft updated = new Draft(id, draft.owner(), version, nextState(resolved), draft.attributes(),
                new Snapshot(resolved, review), draft.expiresAt());
        save(updated);
        jdbc.update("""
                INSERT INTO audit_events (id, correlation_id, actor_ref, operation, outcome, draft_id)
                VALUES (:id, :correlationId, :actor, 'DUPLICATE_REVIEW', 'DISTINCT_CUSTOMER', :draftId)
                """, Map.of("id", UUID.randomUUID(), "correlationId", context.correlationId(),
                        "actor", context.session(), "draftId", id));
        return updated.response();
    }

    private Draft validate(Draft draft, DraftInput.Attributes attributes) {
        DraftInput.Fields fields = DraftInput.validate(attributes);
        List<CustomerQueries.DuplicateMatch> matches = customers.duplicates(
                Objects.requireNonNullElse(attributes.fullName(), ""),
                Objects.requireNonNullElse(fields.validMobile(), ""),
                Objects.requireNonNullElse(fields.validIdentity(), ""));
        boolean hard = matches.stream().anyMatch(match -> match.matchedBy().contains("IDENTITY_REF"));
        boolean changed = draft.snapshot() != null && (!draft.attributes().equals(attributes)
                || !draft.snapshot().validation().matches().equals(matches));
        int version = changed ? draft.version() + 1 : draft.version();
        Review review = draft.snapshot() == null || changed || hard ? null : draft.snapshot().review();
        String duplicateStatus = hard ? "HARD_DUPLICATE"
                : matches.isEmpty() ? "NONE" : review == null ? "REVIEW_REQUIRED" : "RESOLVED";
        Validation validation = new Validation(fields.missing(), fields.errors(), duplicateStatus, matches);
        return new Draft(draft.id(), draft.owner(), version, nextState(validation), attributes,
                new Snapshot(validation, review), draft.expiresAt());
    }

    private static String nextState(Validation validation) {
        return switch (validation.duplicateStatus()) {
            case "HARD_DUPLICATE", "REVIEW_REQUIRED" -> "BLOCKED";
            default -> validation.missingFields().isEmpty() && validation.fieldErrors().isEmpty()
                    ? "READY" : "INCOMPLETE";
        };
    }

    Draft lockOwnedDraft(CrmRequests.Context context, UUID id) {
        return jdbc.query("""
                SELECT id, owner_ref, version, state, full_name, mobile, identity_ref, email, address,
                       validation_result, expires_at
                FROM registration_drafts
                WHERE id = :id AND owner_ref = :owner
                FOR UPDATE
                """, Map.of("id", id, "owner", context.session()), (row, rowNumber) -> {
                    String address = row.getString("address");
                    var attributes = new DraftInput.Attributes(row.getString("full_name"), row.getString("mobile"),
                            row.getString("identity_ref"), row.getString("email"),
                            address == null ? null : json.readValue(address, CustomerQueries.Address.class));
                    return new Draft(row.getObject("id", UUID.class), row.getString("owner_ref"), row.getInt("version"),
                            row.getString("state"), attributes,
                            json.readValue(row.getString("validation_result"), Snapshot.class),
                            row.getObject("expires_at", OffsetDateTime.class).toInstant());
                }).stream().findFirst().orElseThrow(() ->
                        failure(HttpStatus.NOT_FOUND, "DRAFT_NOT_FOUND", "Draft not found."));
    }

    DraftInput.Attributes requireConfirmable(Draft original, int approvedVersion) {
        editable(original, approvedVersion);
        Draft current = validate(original, original.attributes());
        switch (current.snapshot().validation().duplicateStatus()) {
            case "HARD_DUPLICATE" -> throw failure(HttpStatus.CONFLICT, "DUPLICATE_IDENTITY",
                    "This identity is already registered.");
            case "REVIEW_REQUIRED" -> throw failure(HttpStatus.CONFLICT, "DUPLICATE_REVIEW_REQUIRED",
                    "Reload the draft and review the current duplicate candidates.");
            default -> { }
        }
        if (current.version() != approvedVersion) {
            throw failure(HttpStatus.CONFLICT, "STALE_DRAFT", "Reload the draft and use its current version.");
        }
        if (!"READY".equals(original.state()) || !"READY".equals(current.state())) {
            throw failure(HttpStatus.CONFLICT, "DRAFT_NOT_READY", "Complete the registration draft first.");
        }
        return current.attributes();
    }

    void markCommitted(Draft draft) {
        jdbc.update("""
                UPDATE registration_drafts SET state = 'COMMITTED', updated_at = clock_timestamp()
                WHERE id = :id AND owner_ref = :owner
                """, Map.of("id", draft.id(), "owner", draft.owner()));
    }

    private void save(Draft draft) {
        jdbc.update("""
                UPDATE registration_drafts SET full_name = :fullName, mobile = :mobile, email = :email,
                    identity_ref = :identityRef, address = CAST(:address AS jsonb), version = :version,
                    state = :state, validation_result = CAST(:validation AS jsonb), updated_at = clock_timestamp()
                WHERE id = :id AND owner_ref = :owner
                """, parameters(draft));
    }

    private MapSqlParameterSource parameters(Draft draft) {
        DraftInput.Attributes attributes = draft.attributes();
        return new MapSqlParameterSource()
                .addValue("id", draft.id()).addValue("owner", draft.owner())
                .addValue("version", draft.version()).addValue("state", draft.state())
                .addValue("fullName", attributes.fullName()).addValue("mobile", attributes.mobile())
                .addValue("email", attributes.email()).addValue("identityRef", attributes.identityRef())
                .addValue("address", attributes.address() == null ? null : json.writeValueAsString(attributes.address()))
                .addValue("validation", json.writeValueAsString(draft.snapshot()));
    }

    private static void editable(Draft draft, int version) {
        switch (draft.state()) {
            case "COMMITTED" -> throw failure(HttpStatus.CONFLICT, "DRAFT_ALREADY_COMMITTED", "Draft already committed.");
            case "CANCELLED" -> throw failure(HttpStatus.CONFLICT, "DRAFT_CANCELLED", "Draft cancelled.");
            default -> {
                if (expired(draft)) {
                    throw failure(HttpStatus.CONFLICT, "DRAFT_EXPIRED", "Draft expired.");
                }
            }
        }
        if (version != draft.version()) {
            throw failure(HttpStatus.CONFLICT, "STALE_DRAFT", "Reload the draft and use its current version.");
        }
    }

    private static boolean expired(Draft draft) {
        return "EXPIRED".equals(draft.state()) || !Instant.now().isBefore(draft.expiresAt());
    }

    private static boolean terminal(String state) {
        return "EXPIRED".equals(state) || "COMMITTED".equals(state) || "CANCELLED".equals(state);
    }

    record Validation(List<String> missingFields, List<CrmRequests.FieldError> fieldErrors,
            String duplicateStatus, List<CustomerQueries.DuplicateMatch> matches) {}
    record Review(String actor, int version, List<UUID> candidateIds, String reviewedAt) {}
    record Snapshot(Validation validation, Review review) {}
    record DraftResponse(UUID draftId, int version, String state, DraftInput.Attributes attributes,
            Validation validation, String expiresAt) {}

    record Draft(UUID id, String owner, int version, String state, DraftInput.Attributes attributes,
            Snapshot snapshot, Instant expiresAt) {
        DraftResponse response() {
            return new DraftResponse(id, version, state, attributes, snapshot.validation(), expiresAt.toString());
        }

        Draft withState(String state) {
            return new Draft(id, owner, version, state, attributes, snapshot, expiresAt);
        }
    }
}
