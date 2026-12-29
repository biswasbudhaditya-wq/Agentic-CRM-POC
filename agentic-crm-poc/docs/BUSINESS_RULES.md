# Agentic Telecom CRM PoC Business Rules

**Version 0.1** · **Status: Proposed baseline**

## 1. Scope and authority

These rules cover search and registration for individual customers using synthetic data. Core CRM decides whether a customer matches, whether a draft is eligible, and whether a commit succeeded. The agent can propose search and draft actions. The chatbot presents CRM results and collects explicit CSR decisions.

The [architecture](ARCHITECTURE.md) defines the component boundaries. The [requirements](REQUIREMENTS.md) define the expected behavior, and the [data model](DATA_MODEL.md) defines how Core CRM stores the records. The [API contracts](API_CONTRACTS.md) and [test scenarios](TEST_SCENARIOS.md) should use the rule IDs below. Section 6 records the proposed defaults that need validation before implementation.

## 2. Customer search and visibility

| ID | Rule | Requirements |
| --- | --- | --- |
| BR-01 | Accept name, mobile number, or customer reference. Require at least one nonblank criterion. Reject a supplied criterion that fails validation. When multiple criteria are supplied, all must match. | FR-01 |
| BR-02 | Mobile search requires exactly ten ASCII digits, preserved as a string and matched exactly; reject other lengths, spaces, formatting and country prefixes before lookup. This SNAG-001 search correction does not change registration normalization in BR-05. Trim and uppercase customer references before exact lookup. Trim names, collapse internal whitespace, and compare case-insensitively using a literal substring. Sort by normalized name, then by customer reference for a stable order. | FR-01 |
| BR-03 | Return up to 10 matches per search. An empty list means no matches. If more than 10 match, indicate that the list is truncated and ask the CSR to refine the search. If multiple records match, let the CSR select a returned customer before retrieving details. | FR-02, FR-03 |
| BR-04 | For the demo CSR, show name, customer reference, and mobile with only the last four digits visible in search results. Customer details may also show status and email when present. Exclude the synthetic identity reference from both views. The owning CSR may see the exact draft attributes on the review card before confirming. | FR-02, FR-03, FR-07 |

## 3. Registration inputs and duplicate decisions

### BR-05. Validate and normalize inputs

Core CRM applies the same canonical mobile and identity forms during draft validation and final commit. It reports missing and invalid fields separately. The agent asks the CSR for missing or corrected values.

| Field | Required | Proposed validation and normalization |
| --- | --- | --- |
| Full name | Yes | Trim leading and trailing whitespace, collapse internal whitespace, and preserve display case. A blank value counts as missing. |
| Mobile number | Yes | After trimming, accept ASCII digits, an optional leading `+`, spaces, hyphens, and parentheses. Store the digits only, preserving leading zeros. Require 7 to 15 digits. This syntactic PoC rule does not infer a country code. |
| Synthetic identity reference | Yes | Trim and uppercase. Require the `DEMO-` prefix followed by 1 to 24 ASCII letters or digits, for example `DEMO-NEW001`. |
| Email | No | Trim whitespace and treat a blank value as absent. If present, require a syntactically valid single email address. |

**Traceability:** FR-04, FR-05, SR-05.

### BR-06. Evaluate duplicates

| Finding | Outcome |
| --- | --- |
| Exact match on normalized synthetic identity reference | Hard duplicate. Set the draft to `BLOCKED` and disallow an override. Direct the CSR to the existing customer through the normal lookup flow or let them correct a mistaken draft value. |
| No identity match, but an exact normalized mobile or full-name match | Possible duplicate. Keep the draft `BLOCKED` until the CSR resolves the candidate set. Duplicate detection uses the full normalized name, even though search permits a substring. |
| No duplicate findings | The draft can become `READY` when all required values are valid. |

The database enforces unique normalized identity references across customers. Shared mobile numbers and names are allowed. Core CRM rechecks both types of duplicate before committing.

**Traceability:** FR-06, FR-09, SR-05.

### BR-07. Resolve possible duplicates

- The owning CSR reviews the matching records. If an existing record is the intended customer, switch to that record and leave the draft uncommitted.
- If the CSR determines that the proposed customer is distinct from all candidates, record an explicit review decision through a trusted action. Bind the decision to the owning session, current draft version, and candidate set. Proceed to the registration review card only after Core CRM applies that decision and verifies the other fields.
- Edits that change the reviewed attributes, or a change to the match set found during validation, invalidate the duplicate decision and any earlier confirmation. A new identity-reference match always blocks the draft. The duplicate decision itself never creates a customer.

**Traceability:** FR-06–FR-09, SR-03.

## 4. Draft lifecycle

**REG-DISCARD — owner-approved 29 December 2026:** An explicit CSR discard confirmation may cancel an owned unfinished draft at its reviewed version. Cancellation and its audit commit together; stale/foreign/committed drafts cannot be discarded. Cancelled drafts cannot be edited or confirmed. Replaying the successful cancellation's same or immediately previous version returns the existing result without another audit. Existing customers/accounts are never deleted. Pending or uncertain registration confirmation blocks UI discard and retains the original transaction recovery. Clear saved registration UI/context only after verified cancellation; uncertain discard keeps its target for explicit retry. Unsaved local forms need no server write. [Contract](API_CONTRACTS.md#owner-approved-registration-discard--29-december-2026) and [verification](poc3/P3_REGISTRATION_DISCARD_VERIFICATION.md).

| ID | Condition or event | Required result | Requirements |
| --- | --- | --- | --- |
| BR-08 | Validate a new or edited draft | Use `BLOCKED` for a hard duplicate or unresolved possible duplicate identified from valid inputs. Otherwise use `INCOMPLETE` if fields are missing or invalid, or `READY` if all checks pass. Report field issues alongside duplicate findings when both exist. | FR-04–FR-07 |
| BR-09 | Change a reviewed draft | Advance the version when reviewed attributes change or a prior review becomes invalid. Revalidate the draft. A previous version cannot authorize creation. A `READY` draft requires a fresh review card after a change. | FR-05, FR-07, FR-09 |
| BR-10 | Check ownership or expiry | Scope reads, edits, duplicate decisions, and confirmation to the owning CSR session. Proposed expiry is 30 minutes from draft creation, with no extension on edit. At or after the deadline, the draft is ineligible for new confirmation even if its stored state still says `READY`. | FR-07–FR-09, SR-03 |
| BR-11 | Close a draft | A successful commit sets `COMMITTED`. An elapsed deadline makes an open draft `EXPIRED`. If cancellation is exposed, the owning CSR may cancel an open draft and set it to `CANCELLED`. These states are terminal for edits and new commits. A valid replay can return the outcome of a previously committed draft. | FR-09, FR-10 |

`READY` means a draft is eligible for CSR review and confirmation. A draft kept by Core CRM after an agent restart remains subject to its original ownership and expiry. Define the session recovery flow before exposing draft resumption to a new session.

## 5. Confirmation, retries, and audit

| ID | Rule | Requirements |
| --- | --- | --- |
| BR-12 | The chatbot displays the CRM draft values on a structured review card. Only an explicit Confirm action through the trusted handler authorizes the specific draft ID and version in the owning session. Chat text and model tool calls cannot authorize creation. | FR-07, FR-08, SR-02 |
| BR-13 | For a new commit, Core CRM verifies the caller, session, draft version, readiness, expiry, and duplicate checks. It uses the reviewed draft values, generates the customer identifiers, and atomically commits the customer, transaction, success audit event, and draft state. | FR-09, SR-01, SR-04, SR-07 |
| BR-14 | Use one idempotency key for the original confirmation and all retries. For the authorized owner, a matching key and request return the original outcome. Reusing the key for a different draft, version, or owner is rejected. A new key for an already committed draft cannot create a second customer. This applies to sequential retries and simultaneous submissions. | FR-10, FR-11 |
| BR-15 | Treat a timeout or missing transaction status as an unverified outcome. Query transaction status when the reference is available, or retry the same confirmation with its original key. Show success and the customer identifier only after Core CRM confirms the commit. The owning session can retrieve the transaction outcome. | FR-10, FR-11, SR-03, SR-06 |
| BR-16 | Use correlation IDs and structured outcomes to trace search, registration, and confirmation. Record successful creation in the same commit and retain evidence of CSR duplicate decisions. Exclude raw prompts, full identity references, and credentials from audit and operational logs. | FR-06, FR-09, SR-07 |

## 6. Proposed defaults and open details

| Area | Proposed choice or detail to settle |
| --- | --- |
| Search and visibility | Validate AND matching, literal name substring matching, the 10-result cap, and the proposed search and detail field visibility against the demo scenarios. |
| Input formats | Validate the mobile and synthetic identity formats against the fictional seed data. Set field length limits in the API contracts. |
| Duplicate review | Agree on the trusted review action and how the version-bound decision and candidate set are stored. |
| Draft lifecycle | Validate the fixed 30-minute expiry. Decide whether cancellation, restart recovery, and retention cleanup are needed in the PoC. |
| Confirmation recovery | Define how the trusted caller holds and recovers the same idempotency key and transaction reference across a lost response. Specify the API outcome for a missing or still in-flight transaction. |

## 7. Chatbot UI theme

### BR-17. Collect the primary customer address

The proposed minimum address consists of `line1`, `city`, and a two-letter country code. `line2`, `region`, and `postalCode` are optional in this PoC. Trim address strings and uppercase the country code. Preserve postal codes as text. Country-specific required fields remain an open policy decision. Address edits advance the reviewed draft version and require fresh confirmation.

### BR-18. Create the default billing account

The same explicit registration confirmation authorizes the default billing account. Show this on the review card. Core CRM generates the account identifier and reference and links the account to the new customer and primary address. The proposed initial account status is `ACTIVE`. Creating the account establishes a CRM record. Invoice generation, charging, and payment collection are future capabilities.

Customer, address, and billing account creation must succeed together. A failure rolls back the complete registration. A repeated confirmation returns the original customer and account. Trace these rules to FR-12 and FR-13.

### UI-01. Use the Ink Wash palette

Use the Ink Wash palette throughout `chatbot-ui/`. Define the exact colors once as shared CSS custom properties and use them across chat, search results, registration review, and confirmation.

| Color | Hex | Shared CSS token | Default role |
| --- | --- | --- | --- |
| Charcoal | `#4A4A4A` | `--ink-wash-charcoal` | Text on light surfaces and primary action backgrounds |
| Cool gray | `#CBCBCB` | `--ink-wash-gray` | Disabled button backgrounds, borders, and dividers |
| Deep blue | `#17365D` | `--ink-wash-deep-blue` | Header, chat and record panels, secondary buttons, and base for nested surfaces |
| White | `#FFFFFF` | `--ink-wash-white` | Text on dark surfaces |
| Slate blue | `#6D8196` | `--ink-wash-slate` | Accents and a tint for nested surfaces |
| Soft sky blue | `#E2F1FC` | `--ink-wash-sky` | Workspace page background, focus outlines on dark surfaces, and placeholder text |

Use charcoal text on light surfaces and white text on dark surfaces. Give inputs, buttons, and keyboard focus indicators clear contrast against their adjacent surfaces. Communicate validation, errors, and success with visible labels as well as any color cues.

Before signing off on the UI, verify the shared token values and check the chat, search results, and registration and confirmation screens for consistent use and readable states.


### UI-01 owner-approved customer workspace theme exception — 16 December 2026

The owner accepted the customer-tab layout and requested glassmorphism with suitable deep green, light yellow and light green. For that customer workspace enhancement, use the scoped palette, translucent panels, readable text/controls, focus treatment and opaque fallbacks in [the customer workspace design](poc3/P3_CUSTOMER_WORKSPACE_DESIGN.md#owner-approved-glassmorphism-direction). The static preview implements this direction. Existing live and legacy screens retain their implemented theme until the enhancement is authorized for application integration; no global application restyling was performed by this design revision. This explicit owner direction overrides the earlier Ink Wash restriction for the agreed enhancement scope.


The owner subsequently clarified that the glass theme is required across every **live PoC 3 screen**, including global home/search/registration/catalog/matching/Advisor/resources/analytics. Apply the same shared semantic palette and glass shell throughout those pages. The earlier customer-only integration scope is superseded for presentation; the separate original CRM and historical static preview artifacts remain outside the live PoC 3 shell.


### UI-01 owner-approved Cobalt & Navy replacement —17 December2026

The owner approved the Cobalt & Navy comparison sample and explicitly instructed implementation. This supersedes the earlier green/yellow glass exception **for all live PoC 3 screens**. Navy`#0F172A`navigation/headings, cobalt`#2563EB`primary actions/selected navigation, white cards on`#F6F8FC`, cyan`#0891B2`assistance accents, readable body/secondary text and role-specific green/amber/red statuses. Remove ambient tinted gradients and blurred working surfaces; keep explicit focus, selected-tab underline, labels and opaque controls. Theme tokens are centralized/scoped in`customerWorkspace.css`; legacy `.p3-glass-theme` remains a compatibility marker alongside `.p3-cobalt-theme`. Original CRM and historical previews remain separate. See [current design](poc3/P3_CUSTOMER_WORKSPACE_DESIGN.md#current-owner-approved-cobalt--navy-direction) and [verification](poc3/P3_COBALT_THEME_VERIFICATION.md). No functional/API/model/data/dependency change is implied by this styling authorization.
