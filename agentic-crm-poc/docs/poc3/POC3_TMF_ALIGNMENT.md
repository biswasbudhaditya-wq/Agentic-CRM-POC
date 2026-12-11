# PoC 3 — TM Forum Alignment

Version 1.0 | 9 December 2026 | Approved alignment strategy; detailed mapping and version pinning pending P3-M0.

## 1. Scope and claims
Use Information Framework (SID) vocabulary and logical relationships, Business Process Framework (eTOM) process boundaries, Open Digital Architecture (ODA) component responsibilities and selected Open API contracts. The TM Forum data model underpins Open APIs; these frameworks are complementary. A modular monolith can implement logical ODA-inspired boundaries. Do not claim SID, eTOM, ODA component or API conformance certification. No formal conformance test kit execution has been performed.

## 2. Information model mapping
| Local concept | TM Forum reference concept | PoC constraint / deviation |
|---|---|---|
| Customer | Customer / PartyRole | Preserve existing customer record; minimal party semantics, no separate mandatory party rewrite |
| Billing account | BillingAccount | Customer owns multiple accounts; one legacy default; each subscription assigned exactly one owned account |
| Subscription | Product instance | Parent mobile product, local explicit role; CSR uses Subscription terminology |
| Base rate plan definition | ProductSpecification / ProductOffering / characteristics | Base tariff and allowances, independent catalog; not merely a price |
| Rate plan assignment | Related Product instance / configured component | One active base plan per active parent; retain history |
| Add-on definition | ProductOffering | Independent catalog, compatibility rules |
| Purchased add-on | Product / ProductRelationship | Child of subscription, same ownership; no direct customer-level purchased add-on |
| Price definition | ProductOfferingPrice | Effective-dated charge, period, currency, tax/fee conditions |
| Agreed price | ProductPrice / quote price | Versioned snapshot; no retroactive price change |
| Recommendation | Recommendation / recommendation items | Validated eligible candidates and reasons; no execution authorization |
| Quote | Quote / QuoteItem | Version-bound validated configuration and pricing |
| Order | ProductOrder / ProductOrderItem | Trusted submission, order/task state persisted |
| Service | Service instance | Synthetic realization of mobile product |
| SIM / MSISDN | Resource instance | Minimal synthetic inventory and reservations |
| Bill | CustomerBill | Historical finalized invoice projections, existing P2 evidence retained |

The parent/child product convention, exact cardinalities and activation gate are local design decisions (ADR-002), not universal SID requirements. Product/customer references in external representations are permissible without bypassing subscription ownership. Historical P2 `billing_subscription_snapshots` and `billing_order_changes` are not operational inventory or orders.

## 3. eTOM process alignment (conceptual)
| Business flow | Process area / capability | PoC responsibility |
|---|---|---|
| Customer search and registration | Customer relationship / customer information management | Customer and account modules |
| Needs assessment and recommendation | Selling / customer-facing commercial assistance | Product advisor plus deterministic catalog |
| Qualification and quotation | Selling, offer configuration and quote | Qualification and quote modules |
| Order capture and acceptance | Order handling | Product order module, trusted confirmation |
| Delivery and activation | Fulfilment, service configuration/activation, resource provisioning | Deterministic simulated fulfilment, service/resource modules |
| Status and fallout enquiry | Order handling / problem investigation | Read-only agent and rules comparator |
| Bill enquiry and discrepancy | Billing and revenue management / customer bill enquiry | Existing billing evidence, targeted investigation |
| Comparative measurement | Operational performance / continuous improvement | Evaluation layer |

These are process-family descriptions, not official numbered eTOM mappings. M0 must pin a framework release before adding formal process identifiers. Real service assurance, network operations and revenue management remain outside scope.

## 4. ODA responsibility mapping
| Reference | Local implementation |
|---|---|
| TMFC050 Product Recommendation Management | FastAPI product advisory capability, candidate matching and validation in Core CRM; recommendation API facade |
| TMFC027 Product Configurator | Spring Boot qualification, compatible configuration and quote/pricing |
| TMFC003 Product Order Delivery Orchestration and Management | Persistent deterministic fulfilment simulator, task dependencies, inventory progression |
| Product Catalog / Product Inventory responsibilities | Separate logical Spring Boot catalog and operational inventory modules |
| Customer, account and product ordering responsibilities | Separate business modules, governed REST interfaces |

TMFC050's context-based recommendation role, TMFC027's configuration/pricing role and TMFC003's delivery orchestration role are reference boundaries, not requirements to deploy certified components. See official sources below.

## 5. Open API adoption matrix
| API | Capability | Scope / intended owner | Candidate reference major (not pinned) |
|---|---|---|---|
| TMF629 | Customer Management | Map existing customer APIs; Core CRM | v5 |
| TMF666 | Account Management | Extend accounts; Core CRM | Verify in M0 |
| TMF620 | Product Catalog Management | Selected catalog reads; Core CRM | v5 |
| TMF637 | Product Inventory Management | Parent/child inventory read and controlled lifecycle; Core CRM | v5 |
| TMF679 | Product Offering Qualification | Selected eligibility operations; Core CRM | v5 |
| TMF680 | Recommendation Management | Advisory facade, FastAPI; authoritative eligibility/prices in Core CRM | v4 |
| TMF760 | Product Configuration Management | Selected compatible configuration; Core CRM | v5 |
| TMF648 | Quote Management | Selected quote operations; Core CRM | v4 stable (owner-approved; exact asset mapping pending) |
| TMF622 | Product Ordering Management | Capture, authorized submit, enquiry; Core CRM | v5 |
| TMF678 | Customer Bill Management | Map existing finalized bill reads; Core CRM | v5 |
| TMF641 | Service Ordering Management | Limited synthetic task representation | Verify if exposed |
| TMF638 | Service Inventory Management | Minimal synthetic service projection | Verify if exposed |
| TMF639 | Resource Inventory Management | Minimal SIM/MSISDN projection | Verify if exposed |
| TMF632 | Party Management | Conceptual only; retain customer baseline | Not required |

Directory checked 9 December 2026: TMF680 lists v2/v4 and TMF760 v5; multiple core APIs list v4/v5. The owner selected stable TMF648 v4 because v5 is a preview. Other candidate majors remain planning references pending exact asset and operation mapping; none is a certification claim. Choose stable exact specification versions, not previews by default. No need for all API operations or independent services. No payment, prepay balance, trouble ticket or service qualification integration required.

## 6. Contract and state mapping checklist (M0)
For each exposed API record official specification URL, exact version/release, supported resource/operation, required/optional attributes, local projection, identifiers and reference types, lifecycle mapping, monetary semantics, pagination/filtering, authorization, error mapping, deviations and contract tests. Record unsupported operations explicitly. Use existing service credentials behind gateway, not browser. Preserve legacy `/api/customers`, `/api/drafts`, `/api/transactions`, `/api/billing/...`; adapters share business services. Maintain versioned OpenAPI definitions, do not name custom endpoints as conformant TMF endpoints unless documented mapping supports them.

Internal order states DRAFT, ACKNOWLEDGED, IN_PROGRESS, HELD, FAILED, COMPLETED are local; map exact casing/semantics to selected TMF622 version, including item-level state. Do not expose unsupported transitions just because reference API includes them. Product inventory lifecycle and order state are separate. No autonomous recovery. Quote, qualification and configuration validation are deterministic. A recommendation is not an order.

## 7. Verification
Trace P3 requirements to local operations and reference concepts. Test standalone APIs and legacy/new parity, allowed relationships, lifecycle, scope and errors. Record deviations and unimplemented reference fields. Formal certification is out of scope. Full SID release-level conformance mapping remains unverified.

## 8. Official references
Public reference pages checked 9 December 2026:
- [ODA overview](https://www.tmforum.org/oda/about-oda)
- [Information systems / framework context](https://www.tmforum.org/open-digital-architecture/information-systems/)
- [ODA toolkit (SID and eTOM)](https://www.tmforum.org/resources/toolkit/open-digital-architecture-toolkit/)
- [Open API approach and common data model](https://www.tmforum.org/open-digital-architecture/implementation/open-apis/)
- [Open API directory](https://www.tmforum.org/open-digital-architecture/open-apis)
- [TMFC050](https://www.tmforum.org/oda/directory/components-map/core-commerce-management/TMFC050)
- [TMFC027](https://www.tmforum.org/oda/directory/components-map/core-commerce-management/TMFC027)
- [TMFC003](https://www.tmforum.org/oda/directory/components-map/party-management/TMFC003)
- [TMF637 v5 reference](https://www.tmforum.org/open-digital-architecture/open-apis/product-inventory-management-api-tmf637/v5.0)
- [TMF680 v4 reference](https://www.tmforum.org/open-digital-architecture/open-apis/recommendation-management-api-TMF680/v4.0)
- [TMF760 v5 reference](https://www.tmforum.org/open-digital-architecture/open-apis/product-configuration-management-api-TMF760/v5.0)

Project mappings above are architectural proposals/approved local choices, not quotations or normative claims from the references. See [ADRs](POC3_ARCHITECTURE_DECISIONS.md) and [architecture](POC3_ARCHITECTURE.md).
