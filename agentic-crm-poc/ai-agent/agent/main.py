import re
import json
from contextlib import asynccontextmanager
from datetime import date
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .billing_crm import BillingCrmClient, BillingRejected, BillingUnavailable, InvalidBillingResponse
from .billing_investigation import BillingInvestigations, InvestigationError
from .voice_http import install_voice_routes
from .billing_rules import BillingRules, BillingRuleError
from .evaluation_client import EvaluationClient, EvaluationReadError, export_csv
from .chat import ChatService
from .config import Settings
from .contextual_assistance import ContextualAssistance, ContextualError
from .contextual_customers import RegistrationCapability, draft_record
from .interaction_telemetry import record as record_interaction
from .crm_client import AccountOutcomeUnknown, ConfirmationOutcomeUnknown, CrmClient, CrmInvalidResponse, CrmUnavailable, TrustedCrmClient
from .ollama_client import ModelInvalidResponse, ModelUnavailable, OllamaClient
from .order_investigation import OrderInvestigationError, OrderInvestigations
from .product_advisor import AdvisorError, ProductAdvisor
from .sessions import SESSION_COOKIE, SessionStore
from .tools import InvalidToolCall, canonical_uuid
from time import monotonic

CORRELATION_HEADER = "X-Correlation-Id"


class HealthStatus(BaseModel):
    status: Literal["UP"] = "UP"


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    message: str = Field(max_length=4000)

    @field_validator("message")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Supply a nonblank chat message.")
        return value.strip()


class ReviewedDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: int = Field(ge=1, le=2147483647)


class ContextualStart(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    message: str = Field(min_length=1,max_length=4000)
    context_version: int = Field(alias="contextVersion",ge=0)
    client_request_id: str = Field(alias="clientRequestId",min_length=36,max_length=36)

    @field_validator("message")
    @classmethod
    def safe_message(cls,value):
        if not value.strip() or any((ord(c)<32 and c not in "\n\t\r") or 0xD800<=ord(c)<=0xDFFF for c in value):
            raise ValueError("Supply a nonblank message without control characters.")
        return value.strip()


class ContextualTurn(ContextualStart):
    expected_run_version: int = Field(alias="expectedRunVersion",ge=1)


class ContextualAction(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion",ge=0)
    expected_run_version: int = Field(alias="expectedRunVersion",ge=1)
    client_request_id: str = Field(alias="clientRequestId",min_length=36,max_length=36)
    action_id: str = Field(alias="actionId",min_length=36,max_length=36)
    choice_id: str | None = Field(default=None,alias="choiceId",min_length=36,max_length=36)
    needs: dict | None = None


class InvestigationRequest(ChatRequest):
    use_selected_customer: bool = Field(default=False, alias="useSelectedCustomer")


class InvestigationSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: int = Field(ge=1, le=2147483647)
    kind: Literal["CUSTOMER", "ACCOUNT"]
    id: str


class WorkspaceSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    kind: Literal["CUSTOMER", "ACCOUNT", "SUBSCRIPTION", "ORDER"]
    id: str


class DuplicateReviewRequest(ReviewedDraftRequest):
    decision: Literal["DISTINCT_CUSTOMER"]
    candidate_ids: list[str] = Field(alias="candidateIds", min_length=1)


class ConfirmDraftRequest(ReviewedDraftRequest):
    transaction_id: str = Field(alias="transactionId")


class ManualAddress(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    line1: str | None = None
    line2: str | None = None
    city: str | None = None
    region: str | None = None
    postal_code: str | None = Field(default=None, alias="postalCode")
    country_code: str | None = Field(default=None, alias="countryCode")


class ManualAttributes(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    full_name: str | None = Field(default=None, alias="fullName")
    mobile: str | None = None
    identity_ref: str | None = Field(default=None, alias="identityRef")
    email: str | None = None
    address: ManualAddress | None = None


class ManualDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    attributes: ManualAttributes


class ManualDraftEditRequest(ManualDraftRequest):
    version: int = Field(ge=1, le=2147483647)


class ManualAccountRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    type: Literal["POSTPAID", "PREPAID"]
    transaction_id: str = Field(alias="transactionId")


class ProductMatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    needs: dict


class QuotePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    configuration: dict
    catalog_revision: str = Field(alias="catalogRevision", min_length=1, max_length=64)


class QuoteCreateRequest(QuotePreviewRequest):
    needs_version: int | None = Field(default=None, alias="needsVersion", ge=1)
    advisory_run_id: str | None = Field(default=None, alias="advisoryRunId")
    advisory_version: int | None = Field(default=None, alias="advisoryVersion", ge=1)


class AdvisoryStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    message: str | None = Field(default=None, min_length=1, max_length=4000)
    needs: dict | None = None


class AdvisoryAnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: int = Field(ge=1)
    context_version: int = Field(alias="contextVersion", ge=0)
    message: str | None = Field(default=None, min_length=1, max_length=4000)
    needs_patch: dict | None = Field(default=None, alias="needsPatch")


class AdvisoryRecommendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: int = Field(ge=1)
    context_version: int = Field(alias="contextVersion", ge=0)


class OrderConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    quote_id: str = Field(alias="quoteId")
    quote_version: int = Field(alias="quoteVersion", ge=1)
    transaction_id: str = Field(alias="transactionId")


class OrderInvestigationStart(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    order_id: str = Field(alias="orderId")
    mode: Literal["AGENTIC", "DETERMINISTIC"]


class OrderInvestigationRestart(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    version: int = Field(ge=1)


class BillingAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    context_version: int = Field(alias="contextVersion", ge=0)
    objective: Literal["FULL_COMPARISON", "CATEGORY", "EVIDENCE_GAPS", "HYPOTHETICAL_EXCLUSION"]
    category: Literal["ROAMING_USAGE", "DISCOUNT", "RECURRING", "OTHER"] | None = None


class AgentError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        self.message = message


def _correlation_id(candidate: str | None) -> str:
    if candidate and len(candidate) == 36:
        try:
            normalized = str(UUID(candidate))
            if normalized == candidate.lower():
                return normalized
        except ValueError:
            pass
    return str(uuid4())


def create_app(*, model=None, choose_billing_follow_up=None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application):
        try:
            if isinstance(model, OllamaClient) and model._managed: model.begin_prepare()
            yield
        finally:
            application.state.contextual.close()
    app = FastAPI(title="Agentic Telecom CRM Agent", version="0.1.0", lifespan=lifespan)
    settings = Settings.from_environment()
    app.state.settings = settings
    sessions = SessionStore(settings.session_ttl_seconds)
    crm = CrmClient(settings.core_crm_base_url, settings.tool_token)
    trusted_crm = TrustedCrmClient(settings.core_crm_base_url, settings.trusted_action_token)
    if model is None:
        model = OllamaClient(settings.ollama_base_url, settings.ollama_model, manage_readiness=True)
    chat = ChatService(crm, model)
    billing_crm = BillingCrmClient(settings.core_crm_base_url, settings.billing_read_token)
    billing = BillingInvestigations(billing_crm, model,
                                    choose_follow_up=choose_billing_follow_up, prioritize_first=True)
    billing_rules = BillingRules(billing_crm)
    advisor = ProductAdvisor(crm, model)
    order_investigations = OrderInvestigations(crm, model)
    evaluations = EvaluationClient(settings.core_crm_base_url, settings.tool_token)
    contextual = ContextualAssistance(crm, lambda session,trace: revoke_pending_order_review(session,trace),RegistrationCapability(crm,model,lambda session,trace: revoke_pending_order_review(session,trace)),billing=billing_crm,advisor=advisor,model=model,enabled=settings.contextual_assistance_enabled)
    app.state.contextual = contextual

    @app.middleware("http")
    async def set_correlation_id(request: Request, call_next):
        started = monotonic()
        request.state.correlation_id = _correlation_id(request.headers.get(CORRELATION_HEADER))
        record_interaction(request.url.path, request.method, request.state.correlation_id, started, None)
        if request.url.path.startswith("/api/contextual-assistance/"):
            chunks=[];size=0
            async for chunk in request.stream():
                size+=len(chunk)
                if size>32768:
                    record_interaction(request.url.path,request.method,request.state.correlation_id,started,413)
                    return JSONResponse(status_code=413,content={"code":"REQUEST_TOO_LARGE","message":"Assistance requests must not exceed 32 KiB.","correlationId":request.state.correlation_id},headers={"Cache-Control":"no-store",CORRELATION_HEADER:request.state.correlation_id})
                chunks.append(chunk)
            request._body=b"".join(chunks)
            if request._body:
                def distinct_object(pairs):
                    result={}
                    for key,value in pairs:
                        if key in result:raise ValueError("Duplicate JSON field")
                        result[key]=value
                    return result
                try:
                    def invalid_constant(value):raise ValueError("Non-finite JSON number")
                    decoded=json.loads(request._body,object_pairs_hook=distinct_object,parse_constant=invalid_constant)
                    if not isinstance(decoded,dict):raise ValueError("Expected object")
                    pending=[(decoded,0)];nodes=0
                    while pending:
                        item,depth=pending.pop();nodes+=1
                        if depth>32 or nodes>4096:raise ValueError("JSON structure limit")
                        if isinstance(item,str) and any((ord(c)<32 and c not in "\n\r\t") or 0xD800<=ord(c)<=0xDFFF for c in item):raise ValueError("Invalid text")
                        if isinstance(item,dict):pending.extend((v,depth+1) for pair in item.items() for v in pair)
                        elif isinstance(item,list):pending.extend((v,depth+1) for v in item)
                except (ValueError,UnicodeDecodeError,RecursionError):
                    record_interaction(request.url.path,request.method,request.state.correlation_id,started,400)
                    return JSONResponse(status_code=400,content={"code":"INVALID_REQUEST","message":"Supply one valid JSON object without duplicate fields.","correlationId":request.state.correlation_id},headers={"Cache-Control":"no-store",CORRELATION_HEADER:request.state.correlation_id})
        try:
            response = await call_next(request)
        except Exception:
            record_interaction(request.url.path, request.method, request.state.correlation_id, started, 500)
            raise
        response.headers[CORRELATION_HEADER] = request.state.correlation_id
        if request.url.path.startswith(("/api/voice/", "/api/contextual-assistance/", "/api/evaluations", "/api/billing-investigations", "/api/billing/invoices", "/api/billing-analyses",
                                        "/api/manual/", "/api/workspace",
                                        "/api/catalog/", "/api/product-matches", "/api/product-advisories",
                                        "/api/quote-preview", "/api/quotes", "/api/product-orders",
                                        "/api/order-transactions", "/api/order-investigations",
                                        "/api/manual/customers", "/api/resources")):
            response.headers["Cache-Control"] = "no-store"
        record_interaction(request.url.path, request.method, request.state.correlation_id, started,
                           response.status_code, getattr(request.state, "assigned_mode", None),
                           getattr(request.state, "actual_mode", None))
        return response

    @app.exception_handler(AgentError)
    @app.exception_handler(InvestigationError)
    @app.exception_handler(AdvisorError)
    @app.exception_handler(OrderInvestigationError)
    @app.exception_handler(BillingRuleError)
    @app.exception_handler(EvaluationReadError)
    @app.exception_handler(ContextualError)
    async def handle_agent_error(request: Request, error: AgentError | InvestigationError | AdvisorError | OrderInvestigationError | BillingRuleError | EvaluationReadError | ContextualError):
        return JSONResponse(status_code=error.status, content={
            "code": error.code,
            "message": error.message,
            "correlationId": request.state.correlation_id,
        })

    @app.exception_handler(CrmUnavailable)
    async def handle_crm_unavailable(request: Request, error: CrmUnavailable):
        return JSONResponse(status_code=503, content={
            "code": "CRM_UNAVAILABLE",
            "message": "The agent could not complete the Core CRM request.",
            "correlationId": request.state.correlation_id,
        })

    @app.exception_handler(ModelUnavailable)
    async def handle_model_unavailable(request: Request, error: ModelUnavailable):
        return await handle_agent_error(request, AgentError(503, "MODEL_UNAVAILABLE", "Ollama is not available."))

    @app.exception_handler(CrmInvalidResponse)
    async def handle_invalid_crm_response(request: Request, error: CrmInvalidResponse):
        return await handle_agent_error(request, AgentError(
            502, "CRM_INVALID_RESPONSE", "Core CRM returned an invalid response.",
        ))

    @app.exception_handler(ModelInvalidResponse)
    async def handle_invalid_model_response(request: Request, error: ModelInvalidResponse):
        return await handle_agent_error(request, AgentError(
            502, "MODEL_INVALID_RESPONSE", "Ollama returned an invalid response.",
        ))

    @app.exception_handler(ConfirmationOutcomeUnknown)
    async def handle_unverified_confirmation(request: Request, error: ConfirmationOutcomeUnknown):
        return JSONResponse(status_code=504, headers={"Cache-Control": "no-store"}, content={
            "code": "CONFIRMATION_OUTCOME_UNKNOWN",
            "message": "Check the transaction status or retry with the original transaction ID and idempotency key.",
            "correlationId": request.state.correlation_id,
            "transactionId": str(error.transaction_id),
        })

    @app.exception_handler(AccountOutcomeUnknown)
    async def handle_unverified_account(request: Request, error: AccountOutcomeUnknown):
        return JSONResponse(status_code=504, headers={"Cache-Control": "no-store"}, content={
            "code": "ACCOUNT_OUTCOME_UNKNOWN",
            "message": "The account result is unverified. Retry the original request with its saved transaction ID and idempotency key.",
            "correlationId": request.state.correlation_id,
            "transactionId": str(error.transaction_id),
        })

    @app.exception_handler(InvalidToolCall)
    async def handle_invalid_tool(request: Request, error: InvalidToolCall):
        return await handle_agent_error(request, AgentError(422, "INVALID_TOOL_CALL", str(error)))

    @app.exception_handler(RequestValidationError)
    async def handle_invalid_request(request: Request, error: RequestValidationError):
        return await handle_agent_error(request, AgentError(400, "INVALID_REQUEST", "Supply a valid request body."))

    @app.get(
        "/api/health",
        summary="Check agent service liveness",
        responses={
            200: {"headers": {CORRELATION_HEADER: {"schema": {"type": "string", "format": "uuid"}}}}
        },
    )
    def health() -> HealthStatus:
        return HealthStatus()

    @app.post("/api/session", summary="Open or reuse a demo CSR session")
    def open_session(request: Request, response: Response) -> dict[str, str]:
        require_ui_origin(request)
        session, max_age = sessions.open(request.cookies.get(SESSION_COOKIE))
        response.set_cookie(SESSION_COOKIE, session.reference, max_age=max_age, path="/api",
                            httponly=True, samesite="strict")
        response.headers["Cache-Control"] = "no-store"
        return {"status": "ACTIVE"}

    def require_ui_origin(request: Request) -> None:
        origin = request.headers.get("origin")
        if origin != settings.ui_origin and (origin is not None or "sec-fetch-site" in request.headers):
            raise AgentError(403, "FORBIDDEN", "The browser origin is not allowed.")

    def require_session(request: Request):
        session = sessions.get(request.cookies.get(SESSION_COOKIE))
        if session is None:
            raise AgentError(401, "SESSION_REQUIRED", "Open a valid CSR session first.")
        return session

    def resource_uuid(raw_id: str) -> UUID:
        try:
            return canonical_uuid(raw_id)
        except ValueError:
            raise AgentError(400, "INVALID_REQUEST", "Supply a valid UUID.") from None

    install_voice_routes(app,settings,require_session,require_ui_origin)

    def read_owned_record(request: Request, raw_id: str, record_type: str) -> JSONResponse:
        session = require_session(request)
        record_id = resource_uuid(raw_id)
        trace = request.state.correlation_id
        with session.lock:
            if record_type == "draft":
                status, payload = crm.get_draft(record_id, session.reference, trace)
                if status == 200 and session.active_draft_id == record_id:
                    version = payload.get("version")
                    if session.active_draft_version != version:
                        session.active_draft_version = version
                        session.selection_epoch += 1
            else:
                status, payload = crm.get_transaction(record_id, session.reference, trace)
                if status == 200:
                    session.transaction_ids.add(record_id)
        return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    @app.get("/api/drafts/{id}", summary="Read a draft owned by the current session")
    def get_draft(id: str, request: Request) -> JSONResponse:
        return read_owned_record(request, id, "draft")

    @app.get("/api/transactions/{id}", summary="Read a transaction owned by the current session")
    def get_transaction(id: str, request: Request) -> JSONResponse:
        return read_owned_record(request, id, "transaction")

    @app.post("/api/chat", summary="Send a message to the CRM agent")
    def chat_turn(body: ChatRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
        status, payload = chat.turn(session, body.message, request.state.correlation_id)
        return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    def contextual_body(body):
        result=body.model_dump(by_alias=True,exclude_none=True)
        for key in ("clientRequestId","actionId","choiceId"):
            if key in result: result[key]=str(resource_uuid(result[key]))
        return result

    @app.get("/api/contextual-assistance/status",summary="Read contextual capability availability")
    def contextual_status(request: Request):
        require_session(request)
        return {"enabled":contextual.enabled,"contractVersion":"CA-CONTRACT-6"}

    @app.post("/api/contextual-assistance/runs", summary="Start or recover a bounded contextual request")
    def start_contextual(body: ContextualStart,request: Request):
        require_ui_origin(request)
        value,created=contextual.start(require_session(request),contextual_body(body),request.state.correlation_id)
        request.state.assigned_mode="CONTEXTUAL";request.state.actual_mode="DETERMINISTIC"
        return JSONResponse(status_code=201 if created else 200,content=value)

    @app.get("/api/contextual-assistance/runs/{run_id}", summary="Read a session-owned contextual run")
    def read_contextual(run_id: str,request: Request):
        return contextual.get(require_session(request),str(resource_uuid(run_id)),request.state.correlation_id)

    @app.post("/api/contextual-assistance/runs/{run_id}/turns", summary="Clarify a versioned contextual request")
    def turn_contextual(run_id: str,body: ContextualTurn,request: Request):
        require_ui_origin(request)
        return contextual.update(require_session(request),str(resource_uuid(run_id)),contextual_body(body),request.state.correlation_id)

    @app.post("/api/contextual-assistance/runs/{run_id}/actions", summary="Apply an offered scope or cancellation action")
    def action_contextual(run_id: str,body: ContextualAction,request: Request):
        require_ui_origin(request)
        return contextual.update(require_session(request),str(resource_uuid(run_id)),contextual_body(body),request.state.correlation_id,action=True)

    @app.get("/api/customers/{id}", summary="Select a customer from the current search")
    def select_customer(id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
        status, payload = chat.select_customer(session, resource_uuid(id), request.state.correlation_id)
        return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    @app.get("/api/manual/customers", summary="Search customers without model inference")
    def manual_search(request: Request) -> JSONResponse:
        session = require_session(request)
        permitted = {"name", "mobile", "customerRef"}
        fields = list(request.query_params.multi_items())
        if not fields or len(fields) > 3 or len({name for name, _ in fields}) != len(fields) or any(
                name not in permitted or not value.strip() for name, value in fields):
            raise AgentError(400, "INVALID_REQUEST", "Supply one nonblank name, mobile or customerRef criterion per field.")
        criteria = dict(fields)
        if "mobile" in criteria and not re.fullmatch(r"[0-9]{10}", criteria["mobile"]):
            raise AgentError(422, "INVALID_MOBILE", "Supply exactly 10 digits for mobile search, without spaces or a country code.")
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
            status, payload = crm.search(criteria, session.reference, request.state.correlation_id)
            if status == 200:
                try:
                    if type(payload.get("hasMore")) is not bool or not isinstance(payload.get("items"), list):
                        raise ValueError
                    session.customer_candidates = {resource_uuid(item["id"]) for item in payload["items"]}
                except (KeyError, TypeError, ValueError, AgentError) as error:
                    raise CrmInvalidResponse from error
                session.set_customer_selection(None)
        return JSONResponse(status_code=status, content=payload)

    @app.get("/api/catalog/offerings", summary="Browse published catalog without model inference")
    def catalog_offerings(request: Request) -> JSONResponse:
        session = require_session(request)
        permitted = {"connectionType", "role", "lifecycle", "asOf", "catalogRevision", "offeringRef", "limit", "cursor"}
        fields = list(request.query_params.multi_items())
        if len(fields) > len(permitted) or len({key for key, _ in fields}) != len(fields) or any(
                key not in permitted or not value or len(value) > 2048 for key, value in fields):
            raise AgentError(400, "INVALID_REQUEST", "Supply distinct supported catalog filters.")
        status, payload = crm.catalog_offerings(dict(fields), session.reference, request.state.correlation_id)
        if status == 200 and (payload.get("catalogRevision") is None or not isinstance(payload.get("items"), list)
                              or payload.get("nextCursor") is not None and not isinstance(payload["nextCursor"], str)):
            raise CrmInvalidResponse
        return JSONResponse(status_code=status, content=payload)

    @app.get("/api/catalog/offerings/{offering_id}/addons", summary="Read compatible catalog add-ons")
    def catalog_addons(offering_id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        revision = catalog_revision_query(request)
        canonical_id = resource_uuid(offering_id)
        status, payload = crm.catalog_addons(canonical_id, revision,
                                             session.reference, request.state.correlation_id)
        if status == 200 and (not isinstance(payload.get("items"), list)
                              or payload.get("baseOfferingId") != str(canonical_id)):
            raise CrmInvalidResponse
        return JSONResponse(status_code=status, content=payload)

    @app.get("/api/catalog/offerings/{offering_id}", summary="Read one published catalog offering")
    def catalog_offering(offering_id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        revision = catalog_revision_query(request)
        canonical_id = resource_uuid(offering_id)
        status, payload = crm.catalog_offering(canonical_id, revision,
                                               session.reference, request.state.correlation_id)
        if status == 200 and payload.get("id") != str(canonical_id):
            raise CrmInvalidResponse
        return JSONResponse(status_code=status, content=payload)

    def catalog_revision_query(request: Request) -> str | None:
        fields = list(request.query_params.multi_items())
        if len(fields) > 1 or any(key != "catalogRevision" or not value or len(value) > 64 for key, value in fields):
            raise AgentError(400, "INVALID_REQUEST", "Supply one valid catalog revision.")
        return fields[0][1] if fields else None

    def commercial_scope(session, context_version):
        if context_version != session.selection_epoch:
            raise AgentError(409, "STALE_CONTEXT", "Reload the workspace before matching or quoting.")
        if session.selected_customer_id is None or session.selected_account_id is None:
            raise AgentError(409, "CONTEXT_REQUIRED", "Select a customer and billing account first.")
        return session.selected_customer_id, session.selected_account_id

    def billing_view_scope(request: Request):
        session = require_session(request)
        fields = list(request.query_params.multi_items())
        permitted = {"contextVersion", "limit", "cursor"} if request.url.path == "/api/billing/invoices" else {"contextVersion"}
        if len(fields) > len(permitted) or len({key for key, _ in fields}) != len(fields) or any(
                key not in permitted or not value for key, value in fields):
            raise AgentError(400, "INVALID_REQUEST", "Supply supported billing view parameters once.")
        query = dict(fields)
        try:
            version = int(query["contextVersion"])
        except (KeyError, ValueError):
            raise AgentError(400, "INVALID_REQUEST", "Supply the current workspace version.") from None
        with session.lock:
            customer, account = commercial_scope(session, version)
            return session, customer, account, query, version

    def billing_view_result(read, session, customer, account, version):
        try:
            result = read().model_dump(mode="json")
            with session.lock:
                if session.selection_epoch != version or session.selected_customer_id != customer \
                        or session.selected_account_id != account:
                    raise AgentError(409, "STALE_CONTEXT", "The selected billing account changed. Reload the invoice view.")
            return result
        except BillingRejected as error:
            if error.code == "BILLING_SCOPE_NOT_FOUND":
                raise AgentError(404, error.code, "The invoice was not found in this account.") from error
            if error.code == "BILLING_INVOICE_UNAVAILABLE":
                raise AgentError(422, error.code, "The finalized invoice cannot be verified.") from error
            raise AgentError(400, error.code, "The billing read was rejected.") from error
        except BillingUnavailable as error:
            raise AgentError(503, "BILLING_UNAVAILABLE", "The billing read service is unavailable.") from error
        except InvalidBillingResponse as error:
            raise AgentError(502, "BILLING_INVALID_RESPONSE", "The billing service returned invalid invoice data.") from error

    @app.get("/api/billing/invoices", summary="List finalized invoices in the selected account")
    def billing_invoices(request: Request) -> dict:
        session, customer, account, query, version = billing_view_scope(request)
        try:
            limit = int(query.get("limit", "20"))
        except ValueError:
            raise AgentError(400, "INVALID_REQUEST", "Supply an invoice limit from 1 to 50.") from None
        if not 1 <= limit <= 50:
            raise AgentError(400, "INVALID_REQUEST", "Supply an invoice limit from 1 to 50.")
        cursor = query.get("cursor")
        if cursor is not None:
            try:
                if date.fromisoformat(cursor).isoformat() != cursor:
                    raise ValueError
            except ValueError:
                raise AgentError(400, "INVALID_REQUEST", "Supply an ISO invoice cursor.") from None
        return billing_view_result(lambda: billing_crm.invoice_page(customer, account, limit, cursor,
            session=session.reference, trace=request.state.correlation_id, step=str(uuid4())),
            session, customer, account, version)

    @app.get("/api/billing/invoices/{invoice_id}", summary="Read one finalized invoice in the selected account")
    def billing_invoice_detail(invoice_id: str, request: Request) -> dict:
        session, customer, account, _, version = billing_view_scope(request)
        invoice = resource_uuid(invoice_id)
        return billing_view_result(lambda: billing_crm.invoice_detail(customer, account, invoice,
            session=session.reference, trace=request.state.correlation_id, step=str(uuid4())),
            session, customer, account, version)

    @app.post("/api/billing-analyses", summary="Compare selected account bills with read-only rules")
    def billing_analysis(body: BillingAnalysisRequest, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        result = billing_rules.analyze(session, body.context_version, body.objective, body.category,
                                       request.state.correlation_id)
        request.state.assigned_mode = "DETERMINISTIC"
        request.state.actual_mode = "DETERMINISTIC"
        return result

    @app.post("/api/product-matches", summary="Match selected account needs without model inference")
    def product_matches(body: ProductMatchRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        with session.lock:
            customer, account = commercial_scope(session, body.context_version)
            revision_status, revision_page = crm.catalog_offerings({"limit": "1"}, session.reference,
                                                                   request.state.correlation_id)
            if revision_status != 200:
                return JSONResponse(status_code=revision_status, content=revision_page)
            revision = revision_page.get("catalogRevision")
            if not isinstance(revision, str) or not revision:
                raise CrmInvalidResponse
            status, payload = crm.match_products(customer, account, revision, body.needs,
                                                 session.reference, request.state.correlation_id)
            if status == 200 and (payload.get("catalogRevision") != revision
                                  or payload.get("status") not in {"MATCHED", "NO_MATCH", "NEEDS_CLARIFICATION", "LIMIT_REACHED"}
                                  or not isinstance(payload.get("candidates"), list)):
                raise CrmInvalidResponse
            return JSONResponse(status_code=status, content=payload)

    @app.post("/api/product-advisories", summary="Start a scoped Product Advisor run")
    def start_advisory(body: AdvisoryStartRequest, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        if (body.message is None) == (body.needs is None) or body.message is not None and not body.message.strip():
            raise AgentError(400, "INVALID_REQUEST", "Supply exactly one nonblank message or structured needs.")
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
        return advisor.start(session, body.context_version, body.message, body.needs, request.state.correlation_id)

    @app.get("/api/product-advisories/{run_id}", summary="Read this session's Product Advisor run")
    def get_advisory(run_id: str, request: Request) -> dict:
        session = require_session(request)
        return advisor.get(session, str(resource_uuid(run_id)), request.state.correlation_id)

    @app.post("/api/product-advisories/{run_id}/answers", summary="Correct or confirm advisory needs")
    def answer_advisory(run_id: str, body: AdvisoryAnswerRequest, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        if (body.message is None) == (body.needs_patch is None) or body.message is not None and not body.message.strip():
            raise AgentError(400, "INVALID_REQUEST", "Supply exactly one nonblank message or structured needs patch.")
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
        return advisor.answer(session, str(resource_uuid(run_id)), body.version, body.context_version,
                              body.message, body.needs_patch, request.state.correlation_id)

    @app.post("/api/product-advisories/{run_id}/recommend", summary="Match confirmed needs in Core CRM")
    def recommend_advisory(run_id: str, body: AdvisoryRecommendRequest, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        return advisor.recommend(session, str(resource_uuid(run_id)), body.version, body.context_version,
                                 request.state.correlation_id)

    @app.post("/api/quote-preview", summary="Calculate selected configuration without saving a quote")
    def quote_preview(body: QuotePreviewRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        with session.lock:
            customer, account = commercial_scope(session, body.context_version)
            status, payload = crm.preview_quote(customer, account, body.catalog_revision, body.configuration,
                                                session.reference, request.state.correlation_id)
            return JSONResponse(status_code=status, content=payload)

    @app.post("/api/quotes", status_code=201, summary="Explicitly save a reviewed draft quote")
    def create_quote(body: QuoteCreateRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        with session.lock:
            customer, account = commercial_scope(session, body.context_version)
            advisory_run = None
            if (body.advisory_run_id is None) != (body.advisory_version is None):
                raise AgentError(400, "INVALID_REQUEST", "Supply both advisory run ID and version.")
            if body.advisory_run_id is not None:
                advisory_run = advisor._current(session, str(resource_uuid(body.advisory_run_id)),
                                                body.advisory_version, body.context_version)
                if (advisory_run.status != "RECOMMENDED" or advisory_run.catalog_revision != body.catalog_revision
                        or body.needs_version != advisory_run.version or not any(
                            candidate["configuration"] == body.configuration for candidate in advisory_run.candidates)):
                    raise AgentError(422, "INVALID_SELECTION", "Select a current advised configuration.")
            try:
                status, payload = trusted_crm.create_quote(customer, account, body.catalog_revision,
                    body.configuration, body.needs_version, session.reference, request.state.correlation_id)
            except CrmUnavailable as error:
                if error.may_have_received_request:
                    raise AgentError(504, "QUOTE_OUTCOME_UNKNOWN",
                        "The quote result is unverified. Do not submit the same request again automatically.") from error
                raise
            except CrmInvalidResponse as error:
                raise AgentError(504, "QUOTE_OUTCOME_UNKNOWN",
                    "The quote result is unverified. Do not submit the same request again automatically.") from error
            if status >= 500:
                raise AgentError(504, "QUOTE_OUTCOME_UNKNOWN",
                    "The quote result is unverified. Do not submit the same request again automatically.")
            if status == 201:
                try:
                    valid_id = str(UUID(payload["id"])) == payload["id"]
                except (KeyError, TypeError, ValueError):
                    valid_id = False
                if (not valid_id or payload.get("customerId") != str(customer)
                        or payload.get("accountId") != str(account)
                        or payload.get("catalogRevision") != body.catalog_revision
                        or not isinstance(payload.get("price"), dict)):
                    raise AgentError(504, "QUOTE_OUTCOME_UNKNOWN",
                        "The quote result is unverified. Do not submit the same request again automatically.")
                session.active_quote = {"id": payload["id"], "quoteRef": payload.get("quoteRef"),
                                        "version": payload.get("version"), "status": payload.get("status")}
                session.selection_epoch += 1
                if advisory_run is not None:
                    session.advisory_quote_bindings[payload["id"]] = (advisory_run.id, advisory_run.version)
                    advisory_run.context_version = session.selection_epoch
            return JSONResponse(status_code=status, content=payload)

    @app.get("/api/quotes/{quote_id}", summary="Read a quote owned by this session and selected scope")
    def get_quote(quote_id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        quote_uuid = resource_uuid(quote_id)
        with session.lock:
            if session.selected_customer_id is None or session.selected_account_id is None:
                raise AgentError(404, "RESOURCE_NOT_FOUND", "Quote not found in this workspace.")
            binding = session.advisory_quote_bindings.get(str(quote_uuid))
            if binding is not None and (session.advisory is None or
                    (session.advisory.id, session.advisory.version) != binding or
                    session.active_quote is None or session.active_quote.get("id") != str(quote_uuid)):
                raise AgentError(409, "STALE_QUOTE", "This advisory quote is no longer current.")
            status, payload = crm.get_quote(quote_uuid, session.reference, request.state.correlation_id)
            if status == 200 and (payload.get("id") != str(quote_uuid)
                                  or payload.get("customerId") != str(session.selected_customer_id)
                                  or payload.get("accountId") != str(session.selected_account_id)):
                raise AgentError(404, "RESOURCE_NOT_FOUND", "Quote not found in this workspace.")
            return JSONResponse(status_code=status, content=payload)

    def revoke_pending_order_review(session, trace):
        quote_id = session.order_review_authorized_quote_id
        if quote_id is None:
            return
        status, payload = trusted_crm.revoke_order_review(quote_id, session.reference, trace)
        if status not in {200, 404}:
            raise AgentError(503, "ORDER_REVIEW_UNAVAILABLE", "The quote review could not be invalidated.")
        session.order_review_authorized_quote_id = None

    @app.post("/api/product-orders/confirm", summary="Explicitly submit one current reviewed quote")
    def confirm_product_order(body: OrderConfirmRequest, request: Request,
                              idempotency_key: Annotated[str, Header(alias="Idempotency-Key")]) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        quote_id = resource_uuid(body.quote_id)
        transaction_id = resource_uuid(body.transaction_id)
        key = resource_uuid(idempotency_key)
        trace = request.state.correlation_id
        with session.lock:
            recorded = session.order_submission_requests.get(str(transaction_id))
            fingerprint = (str(quote_id), body.quote_version, str(key),
                           str(session.selected_customer_id), str(session.selected_account_id))
            if recorded is not None and recorded != fingerprint:
                raise AgentError(409, "TRANSACTION_ID_CONFLICT", "Use the original order submission details.")
            if recorded is None:
                customer, account = commercial_scope(session, body.context_version)
                if session.active_quote is None or session.active_quote.get("id") != str(quote_id):
                    raise AgentError(409, "STALE_QUOTE", "Select the current reviewed quote first.")
                status, quote = crm.get_quote(quote_id, session.reference, trace)
                if status != 200:
                    return JSONResponse(status_code=status, content=quote)
                if (quote.get("id") != str(quote_id) or quote.get("customerId") != str(customer)
                        or quote.get("accountId") != str(account) or quote.get("version") != body.quote_version
                        or quote.get("status") != "OPEN"):
                    raise AgentError(409, "STALE_QUOTE", "Review a current open quote before submitting.")
                needs_version = quote.get("needsVersion")
                if needs_version is not None:
                    binding = session.advisory_quote_bindings.get(str(quote_id))
                    if binding is not None and (session.advisory is None or
                            (session.advisory.id, session.advisory.version) != binding or
                            session.advisory.status != "RECOMMENDED"):
                        raise AgentError(409, "STALE_QUOTE", "The advised needs changed. Create a new quote.")
                    status, review = trusted_crm.authorize_order_review(
                        quote_id, needs_version, binding, session.reference, trace)
                    if status != 200:
                        return JSONResponse(status_code=status, content=review)
                    session.order_review_authorized_quote_id = str(quote_id)
                session.order_submission_requests[str(transaction_id)] = fingerprint
            elif session.selected_customer_id is None or session.selected_account_id is None:
                raise AgentError(409, "CONTEXT_REQUIRED", "Restore the selected customer and account first.")
            try:
                status, result = trusted_crm.confirm_order(quote_id, body.quote_version, transaction_id,
                                                           key, session.reference, trace)
            except (CrmUnavailable, CrmInvalidResponse) as error:
                raise AgentError(504, "ORDER_SUBMISSION_OUTCOME_UNKNOWN",
                                 "The order result is unverified. Check the original transaction before retrying.") from error
            if status >= 500:
                raise AgentError(504, "ORDER_SUBMISSION_OUTCOME_UNKNOWN",
                                 "The order result is unverified. Check the original transaction before retrying.")
            if status == 201:
                if (result.get("transactionId") != str(transaction_id) or result.get("quoteId") != str(quote_id)
                        or result.get("status") != "ACKNOWLEDGED" or not isinstance(result.get("orderRef"), str)):
                    raise AgentError(504, "ORDER_SUBMISSION_OUTCOME_UNKNOWN",
                                     "The order result is unverified. Check the original transaction.")
                order_id = resource_uuid(result.get("orderId"))
                session.active_order = {"id": str(order_id), "orderRef": result["orderRef"],
                                        "status": result["status"], "version": result["version"],
                                        "accountId": str(session.selected_account_id)}
                session.active_quote = None
                session.order_review_authorized_quote_id = None
                session.selection_epoch += 1
            return JSONResponse(status_code=status, content=result)

    @app.get("/api/order-transactions/{transaction_id}", summary="Recover an original owned order submission")
    def get_order_transaction(transaction_id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        transaction = resource_uuid(transaction_id)
        with session.lock:
            if str(transaction) not in session.order_submission_requests:
                raise AgentError(404, "ORDER_TRANSACTION_NOT_FOUND", "Transaction not found in this session.")
            status, payload = crm.get_order_transaction(transaction, session.reference, request.state.correlation_id)
            if status == 200 and payload.get("transactionId") != str(transaction):
                raise CrmInvalidResponse
            return JSONResponse(status_code=status, content=payload)

    @app.get("/api/resources", summary="Read fictional resource inventory")
    def list_resources(request: Request) -> JSONResponse:
        session = require_session(request)
        fields = list(request.query_params.multi_items())
        allowed = {"type", "status", "cursor", "limit"}
        if (len(fields) > len(allowed) or len({key for key, _ in fields}) != len(fields) or any(
                key not in allowed or not value or len(value) > 64 for key, value in fields)):
            raise AgentError(400, "INVALID_REQUEST", "Supply distinct supported resource filters.")
        filters = dict(fields)
        if filters.get("type", "ALL") not in {"ALL", "SIM", "MSISDN"} or \
                filters.get("status", "ALL") not in {"ALL", "AVAILABLE", "RESERVED", "ASSIGNED"} or \
                filters.get("cursor") is not None and not re.fullmatch(r"(?:SIM|MSISDN)-[0-9]{6}", filters["cursor"]) or \
                not filters.get("limit", "20").isdigit() or not 1 <= int(filters.get("limit", "20")) <= 50:
            raise AgentError(400, "INVALID_REQUEST", "Supply valid resource filters and page size.")
        status, payload = crm.list_resources(filters, session.reference, request.state.correlation_id)
        if status == 200 and (not isinstance(payload.get("items"), list) or
                              not all(isinstance(item, dict) and
                                      re.fullmatch(r"(?:SIM|MSISDN)-[0-9]{6}", item.get("resourceRef", "")) and
                                      item.get("resourceType") in {"SIM", "MSISDN"} and
                                      isinstance(item.get("syntheticIdentifier"), str) and
                                      re.fullmatch(r"[0-9]{10}" if item["resourceType"] == "MSISDN" else r"[0-9]{15}",
                                                   item["syntheticIdentifier"]) and
                                      item.get("status") in {"AVAILABLE", "RESERVED", "ASSIGNED"}
                                      for item in payload["items"]) or
                              payload.get("nextCursor") is not None and not isinstance(payload["nextCursor"], str)):
            raise CrmInvalidResponse
        return JSONResponse(status_code=status, content=payload)

    @app.get("/api/orders", summary="List orders in the selected customer account")
    def list_orders(request: Request, limit: int = 20, cursor: str | None = None) -> JSONResponse:
        session = require_session(request)
        if limit < 1 or limit > 50 or cursor is not None and (len(cursor) > 64 or not cursor.startswith("ORD-")):
            raise AgentError(400, "INVALID_REQUEST", "Supply a valid order page size and cursor.")
        with session.lock:
            if session.selected_customer_id is None or session.selected_account_id is None:
                raise AgentError(409, "CONTEXT_REQUIRED", "Select a customer and account first.")
            status, payload = crm.list_orders(session.selected_customer_id, session.selected_account_id,
                                              session.reference, request.state.correlation_id,
                                              limit=limit, cursor=cursor)
            if status == 200 and (not isinstance(payload.get("items"), list)
                                  or not all(item.get("id") and item.get("orderRef") for item in payload["items"])):
                raise CrmInvalidResponse
            return JSONResponse(status_code=status, content=payload)

    @app.get("/api/orders/{order_id}", summary="Read one order in the selected customer account")
    def get_order(order_id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        order = resource_uuid(order_id)
        with session.lock:
            if session.selected_customer_id is None or session.selected_account_id is None:
                raise AgentError(404, "RESOURCE_NOT_FOUND", "Order not found in this workspace.")
            status, payload = crm.get_order(session.selected_customer_id, order, session.reference,
                                            request.state.correlation_id)
            if status == 200 and (payload.get("id") != str(order) or
                                  payload.get("customerId") != str(session.selected_customer_id) or
                                  payload.get("accountId") != str(session.selected_account_id)):
                raise AgentError(404, "RESOURCE_NOT_FOUND", "Order not found in this workspace.")
            return JSONResponse(status_code=status, content=payload)

    @app.post("/api/order-investigations", summary="Diagnose a scoped order without business writes")
    def start_order_investigation(body: OrderInvestigationStart, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        order_id = str(resource_uuid(body.order_id))
        with session.lock:
            result = order_investigations.start(session, order_id, body.mode, body.context_version,
                                                request.state.correlation_id)
            request.state.assigned_mode = body.mode
            request.state.actual_mode = result["executionMode"]
            return result

    @app.get("/api/order-investigations/{run_id}", summary="Read a current order diagnosis")
    def get_order_investigation(run_id: str, request: Request) -> dict:
        session = require_session(request)
        with session.lock:
            result = order_investigations.get(session, str(resource_uuid(run_id)),
                                              request.state.correlation_id)
            request.state.assigned_mode = result["mode"]
            request.state.actual_mode = result["executionMode"]
            return result

    @app.post("/api/order-investigations/{run_id}/restart", summary="Restart after a changed order revision")
    def restart_order_investigation(run_id: str, body: OrderInvestigationRestart, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        with session.lock:
            result = order_investigations.restart(session, str(resource_uuid(run_id)), body.version,
                                                  body.context_version, request.state.correlation_id)
            request.state.assigned_mode = result["mode"]
            request.state.actual_mode = result["executionMode"]
            return result

    @app.get("/api/manual/customers/{id}", summary="Read a customer selected from this session's results")
    def manual_customer(id: str, request: Request) -> JSONResponse:
        session = require_session(request)
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
        status, payload = chat.select_customer(session, resource_uuid(id), request.state.correlation_id)
        return JSONResponse(status_code=status, content=payload)

    @app.get("/api/manual/customers/{id}/accounts", summary="Read accounts for the selected customer")
    def manual_accounts(id: str, request: Request, limit: int = 20, cursor: str | None = None) -> JSONResponse:
        session = require_session(request)
        customer_id = resource_uuid(id)
        if limit < 1 or limit > 50 or cursor is not None and len(cursor) > 2048:
            raise AgentError(400, "INVALID_REQUEST", "Supply a valid account page size and cursor.")
        if set(request.query_params) - {"limit", "cursor"} or any(
                len(request.query_params.getlist(name)) != 1 for name in request.query_params):
            raise AgentError(400, "INVALID_REQUEST", "Remove unsupported or repeated account query parameters.")
        with session.lock:
            if session.selected_customer_id != customer_id:
                raise AgentError(404, "CUSTOMER_NOT_FOUND", "Select this customer first.")
            status, payload = crm.list_accounts(customer_id, session.reference, request.state.correlation_id,
                                                limit=limit, cursor=cursor)
            if status == 200 and (not isinstance(payload.get("items"), list)
                                  or payload.get("nextCursor") is not None and not isinstance(payload["nextCursor"], str)):
                raise CrmInvalidResponse
            if status == 200:
                try:
                    session.account_candidates.update({resource_uuid(item["id"]): item for item in payload["items"]})
                except (KeyError, TypeError, AgentError) as error:
                    raise CrmInvalidResponse from error
        return JSONResponse(status_code=status, content=payload)

    @app.get("/api/manual/customers/{customer_id}/accounts/{account_id}/subscriptions",
             summary="Read operational subscriptions for a listed customer account")
    def manual_subscriptions(customer_id: str, account_id: str, request: Request,
                             limit: int = 20, cursor: str | None = None) -> JSONResponse:
        session = require_session(request)
        customer = resource_uuid(customer_id)
        account = resource_uuid(account_id)
        if limit < 1 or limit > 50 or cursor is not None and len(cursor) > 2048:
            raise AgentError(400, "INVALID_REQUEST", "Supply a valid subscription page size and cursor.")
        if set(request.query_params) - {"limit", "cursor"} or any(
                len(request.query_params.getlist(name)) != 1 for name in request.query_params):
            raise AgentError(400, "INVALID_REQUEST", "Remove unsupported or repeated subscription filters.")
        with session.lock:
            if session.selected_customer_id != customer or account not in session.account_candidates:
                raise AgentError(404, "RESOURCE_NOT_FOUND", "Subscriptions not found in this workspace.")
            status, payload = crm.list_subscriptions(customer, account, session.reference,
                                                      request.state.correlation_id, limit=limit, cursor=cursor)
            if status == 200 and (not isinstance(payload.get("items"), list)
                                  or payload.get("nextCursor") is not None
                                  and not isinstance(payload["nextCursor"], str)
                                  or any(not isinstance(item, dict)
                                      or item.get("customerId") != str(customer)
                                      or item.get("accountId") != str(account)
                                      for item in payload["items"])):
                raise CrmInvalidResponse
            return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    @app.get("/api/manual/customers/{customer_id}/accounts/{account_id}/subscriptions/{subscription_id}",
             summary="Read one operational subscription in the listed account")
    def manual_subscription(customer_id: str, account_id: str, subscription_id: str,
                            request: Request) -> JSONResponse:
        session = require_session(request)
        customer = resource_uuid(customer_id)
        account = resource_uuid(account_id)
        product = resource_uuid(subscription_id)
        with session.lock:
            if session.selected_customer_id != customer or account not in session.account_candidates:
                raise AgentError(404, "RESOURCE_NOT_FOUND", "Subscription not found in this workspace.")
            status, payload = crm.get_subscription(customer, account, product, session.reference,
                                                    request.state.correlation_id)
            if status == 200 and (payload.get("id") != str(product)
                                  or payload.get("customerId") != str(customer)
                                  or payload.get("accountId") != str(account)):
                raise CrmInvalidResponse
            return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    @app.get("/api/workspace", summary="Read this session's authoritative workspace context")
    def get_workspace(request: Request) -> dict:
        session = require_session(request)
        with session.lock:
            return session.workspace()

    @app.post("/api/workspace/selection", summary="Select a currently offered workspace resource")
    def select_workspace(body: WorkspaceSelection, request: Request) -> dict:
        require_ui_origin(request)
        session = require_session(request)
        selected_id = resource_uuid(body.id)
        if body.kind in {"SUBSCRIPTION", "ORDER"}:
            raise AgentError(409, "DOMAIN_UNAVAILABLE", "This workspace domain is not available yet.")
        if body.kind == "CUSTOMER":
            with session.lock:
                revoke_pending_order_review(session, request.state.correlation_id)
                if body.context_version != session.selection_epoch:
                    raise AgentError(409, "STALE_CONTEXT", "Reload the workspace before selecting a resource.")
                if selected_id not in session.customer_candidates:
                    raise AgentError(404, "CUSTOMER_NOT_FOUND", "Select a customer from this session's results.")
                status, payload = crm.get_customer(selected_id, session.reference, request.state.correlation_id)
                if status != 200:
                    return JSONResponse(status_code=status, content=payload)
                if payload.get("id") != str(selected_id):
                    raise CrmInvalidResponse
                session.set_customer_selection(selected_id, payload)
                return session.workspace()
        with session.lock:
            revoke_pending_order_review(session, request.state.correlation_id)
            if body.context_version != session.selection_epoch:
                raise AgentError(409, "STALE_CONTEXT", "Reload the workspace before selecting a resource.")
            if session.selected_customer_id is None or selected_id not in session.account_candidates:
                raise AgentError(404, "ACCOUNT_NOT_FOUND", "Choose an account offered for the selected customer.")
            account = session.account_candidates[selected_id]
            session.selected_account_id = selected_id
            session.selected_account_summary = account.copy()
            session.active_quote = None
            session.advisory = None
            session.active_order = None
            session.order_investigation = None
            session.selection_epoch += 1
            return session.workspace()

    @app.post("/api/manual/customers/{id}/accounts", status_code=201,
              summary="Explicitly create an account for the selected customer")
    def manual_create_account(id: str, body: ManualAccountRequest, request: Request,
                              idempotency_key: Annotated[str, Header(alias="Idempotency-Key")]) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        customer_id = resource_uuid(id)
        transaction_id = resource_uuid(body.transaction_id)
        key = resource_uuid(idempotency_key)
        with session.lock:
            if session.selected_customer_id != customer_id:
                raise AgentError(404, "CUSTOMER_NOT_FOUND", "Select this customer first.")
            status, payload = trusted_crm.create_account(customer_id, body.type, transaction_id, key,
                                                         session.reference, request.state.correlation_id)
        return JSONResponse(status_code=status, content=payload)

    def bind_draft(session, payload) -> None:
        try:
            draft_id = resource_uuid(payload["draftId"])
            version = payload["version"]
            if type(version) is not int or version < 1 or not isinstance(payload["validation"], dict):
                raise ValueError
        except (KeyError, TypeError, ValueError, AgentError) as error:
            raise CrmInvalidResponse from error
        if session.active_draft_id != draft_id or session.active_draft_version != version:
            session.active_draft_id = draft_id
            session.active_draft_version = version
            session.selection_epoch += 1

    @app.post("/api/manual/drafts", summary="Create a registration draft without model inference")
    def manual_create_draft(body: ManualDraftRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        with session.lock:
            status, payload = crm.prepare_draft(body.attributes.model_dump(by_alias=True, exclude_unset=True),
                                                session.reference, request.state.correlation_id)
            if status == 200:
                bind_draft(session, payload)
        return JSONResponse(status_code=status, content=payload)

    @app.post("/api/drafts/{id}/discard", summary="Explicitly discard an owned registration draft")
    def discard_draft(id: str, body: ReviewedDraftRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        draft_id = resource_uuid(id)
        with session.lock:
            if any(run.busy for run in session.contextual_runs.values()):
                raise AgentError(409, "ASSISTANCE_IN_PROGRESS", "Stop or finish the current assistance before discarding registration.")
            if session.active_draft_id is not None and session.active_draft_id != draft_id:
                raise AgentError(409, "STALE_DRAFT", "A different registration is active. Review it before discarding.")
            status, payload = trusted_crm.discard_draft(draft_id, body.version, session.reference, request.state.correlation_id)
            if status == 200:
                draft_record(payload)
                if (payload.get("draftId") != str(draft_id) or payload.get("state") != "CANCELLED"
                        or type(payload.get("version")) is not int or payload["version"] not in {body.version, body.version + 1}
                        or not isinstance(payload.get("attributes"), dict) or not isinstance(payload.get("validation"), dict)):
                    raise CrmInvalidResponse
                if session.active_draft_id == draft_id:
                    session.active_draft_id = None
                    session.active_draft_version = None
                    session.selection_epoch += 1
                for run in session.contextual_runs.values():
                    if run.draft_binding and run.draft_binding[0] == str(draft_id):
                        run.state, run.cards, run.offers = "CANCELLED", [], {}
                        run.draft_binding = None
                        run.receipts.clear()
                        run.completed_cards.clear()
                        run.history.clear()
                        run.pending_task = None
                        run.version += 1
                return JSONResponse(content={"draft": payload, "workspace": session.workspace()})
            return JSONResponse(status_code=status, content=payload)

    @app.patch("/api/manual/drafts/{id}", summary="Edit the active manual registration draft")
    def manual_edit_draft(id: str, body: ManualDraftEditRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        draft_id = resource_uuid(id)
        with session.lock:
            if session.active_draft_id != draft_id:
                raise AgentError(404, "DRAFT_NOT_FOUND", "This draft is not active in the CSR session.")
            if session.active_draft_version != body.version:
                raise AgentError(409, "STALE_DRAFT", "Reload the draft before editing.")
            status, payload = crm.update_draft(draft_id, body.version,
                                               body.attributes.model_dump(by_alias=True, exclude_unset=True),
                                               session.reference, request.state.correlation_id)
            if status == 200:
                bind_draft(session, payload)
        return JSONResponse(status_code=status, content=payload)

    @app.post("/api/billing-investigations", summary="Start a billing investigation")
    def start_investigation(body: InvestigationRequest, request: Request):
        require_ui_origin(request)
        session = require_session(request)
        return billing.start(session, body.message, body.use_selected_customer, request.state.correlation_id)

    @app.post("/api/billing-investigations/{runId}/selection", summary="Select a customer or account for this investigation")
    def select_investigation(runId: str, body: InvestigationSelection, request: Request):
        require_ui_origin(request)
        session = require_session(request)
        return billing.select(session, str(resource_uuid(runId)), body.version, body.kind, str(resource_uuid(body.id)),
                              request.state.correlation_id)

    @app.post("/api/drafts/{id}/duplicate-review", summary="Record an explicit CSR duplicate decision")
    def review_duplicates(id: str, body: DuplicateReviewRequest, request: Request) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        draft_id = resource_uuid(id)
        candidate_ids = [resource_uuid(candidate) for candidate in body.candidate_ids]
        if len(set(candidate_ids)) != len(candidate_ids):
            raise AgentError(400, "INVALID_REQUEST", "Supply distinct customer UUIDs.")
        with session.lock:
            status, payload = trusted_crm.review_duplicates(
                draft_id, body.version, candidate_ids, session.reference, request.state.correlation_id,
            )
            if status == 200 and session.active_draft_id == draft_id:
                session.active_draft_version = payload.get("version")
                session.selection_epoch += 1
        return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    @app.post("/api/drafts/{id}/confirm", status_code=201, summary="Explicitly confirm a reviewed draft")
    def confirm_draft(id: str, body: ConfirmDraftRequest, request: Request,
                      idempotency_key: Annotated[str, Header(alias="Idempotency-Key")]) -> JSONResponse:
        require_ui_origin(request)
        session = require_session(request)
        draft_id = resource_uuid(id)
        transaction_id = resource_uuid(body.transaction_id)
        key = resource_uuid(idempotency_key)
        with session.lock:
            status, payload = trusted_crm.confirm(
                draft_id, body.version, transaction_id, key, session.reference, request.state.correlation_id,
            )
            if status == 201:
                session.transaction_ids.add(transaction_id)
                if session.active_draft_id == draft_id:
                    session.active_draft_id = None
                    session.active_draft_version = None
                    session.selection_epoch += 1
        return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    def evaluation_read(request, suffix, *, exporting=False):
        session = require_session(request)
        if request.headers.get("origin") is not None or request.headers.get("sec-fetch-site") == "cross-site":
            require_ui_origin(request)
        items = list(request.query_params.multi_items())
        allowed = {"reportingVersion", "workflow", "assignedMode", "actualMode", "scenario", "outcome",
                   "modelDigest", "catalogRevision", "from", "to", "limit", "offset"}
        if exporting:
            allowed.add("format")
        if len({key for key, _ in items}) != len(items) or any(key not in allowed or not value for key, value in items):
            raise AgentError(400, "INVALID_REQUEST", "Supply supported evaluation parameters once.")
        query = dict(items)
        format_ = query.pop("format", "json")
        if format_ not in {"json", "csv"}:
            raise AgentError(400, "INVALID_REQUEST", "Choose JSON or CSV export.")
        result = evaluations.read(suffix, query, session.reference, request.state.correlation_id)
        require_session(request)  # An expired session must not receive a late archive response.
        if exporting:
            from fastapi.responses import Response
            import json
            body = export_csv(result) if format_ == "csv" else json.dumps(result, allow_nan=False)
            return Response(body, media_type="text/csv" if format_ == "csv" else "application/json",
                headers={"Cache-Control": "no-store", "Content-Disposition":
                    'attachment; filename="evaluation-' + suffix.split('/')[1] + '.' + format_ + '"'})
        return result

    @app.get("/api/evaluations")
    def evaluation_batches(request: Request):
        return evaluation_read(request, "")

    @app.get("/api/evaluations/{batch_id}/export")
    def evaluation_export(request: Request, batch_id: str):
        return evaluation_read(request, "/" + str(resource_uuid(batch_id)) + "/export", exporting=True)

    @app.get("/api/evaluations/{batch_id}/trials/{run_id}")
    def evaluation_trial(request: Request, batch_id: str, run_id: str):
        return evaluation_read(request, "/" + str(resource_uuid(batch_id)) + "/trials/" + str(resource_uuid(run_id)))

    @app.get("/api/evaluations/{batch_id}/trials")
    def evaluation_trials(request: Request, batch_id: str):
        return evaluation_read(request, "/" + str(resource_uuid(batch_id)) + "/trials")

    @app.get("/api/evaluations/{batch_id}")
    def evaluation_summary(request: Request, batch_id: str):
        return evaluation_read(request, "/" + str(resource_uuid(batch_id)))

    return app


app = create_app()
