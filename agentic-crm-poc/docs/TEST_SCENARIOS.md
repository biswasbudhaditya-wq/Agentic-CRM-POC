# Registration address and billing account scenarios

These scenarios cover FR-12, FR-13, BR-17, and BR-18.

| Scenario | Expected evidence |
| --- | --- |
| Missing required address field | Draft is INCOMPLETE and returns the missing field path. No customer or account is created. |
| Address changed after review | Draft version advances. Confirmation of the old version is rejected. |
| Successful registration | One customer, primary address, default billing account, transaction, and success audit are persisted. Account and address ownership match the customer. |
| Failure during account insertion | Entire registration rolls back. No customer, address, successful transaction, or success audit remains, and the draft is uncommitted. |
| Repeated, simultaneous, or lost-response confirmation | Exactly one customer and default account. Same-key recovery returns the original customer and account IDs. |
| Customer detail retrieval | The permitted address and default account summary match persisted data. Search summaries retain the documented masking. |
| Authorized search and detail audit | Found and missing results have the expected operation and outcome, owner session, trace, and timestamp. The audit contains no search terms or customer details. |
| Database interruption and unexpected database error | Unavailable connections return structured HTTP 503. A forced billing or audit constraint failure returns HTTP 500 with no SQL details and rolls back the registration. |

## Chatbot milestone

| Scenario | Expected evidence |
| --- | --- |
| Empty search or shared name | The empty state gives the CSR another search option. Multiple matches display masked mobile numbers and customer references. Selecting a record shows the CRM address and billing account. An unowned selection is rejected. |
| Incomplete or edited draft | The draft displays missing fields and CRM validation messages. The updated address appears with a new version. Confirmation of the earlier version is rejected. |
| Duplicate review | A hard identity match blocks confirmation. For a possible duplicate, selecting an existing customer leaves the draft uncommitted. A distinct-customer decision applies to the reviewed version and complete candidate set. |
| Explicit confirmation | Chat alone creates no customer. The Confirm button is available for a ready draft and submits once while a request is in flight. The success card uses the returned customer and account references. |
| Unverified confirmation | A missing response leaves the transaction reference visible after a refresh. A successful status lookup resolves it. If no result exists, only a session that still owns the draft can retry with the original identifiers and version. |
| Browser presentation | Verify the Ink Wash palette, visible keyboard focus, search and draft card layouts, in-flight and error feedback, and confirmation and recovery controls at desktop and narrow widths. |
