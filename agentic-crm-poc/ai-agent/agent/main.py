from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .billing_crm import BillingCrmClient
from .billing_investigation import BillingInvestigations, InvestigationError
from .chat import ChatService
from .config import Settings
from .interaction_telemetry import record as record_interaction
from .crm_client import AccountOutcomeUnknown, ConfirmationOutcomeUnknown, CrmClient, CrmInvalidResponse, CrmUnavailable, TrustedCrmClient
from .ollama_client import ModelInvalidResponse, ModelUnavailable, OllamaClient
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
    app = FastAPI(title="Agentic Telecom CRM Agent", version="0.1.0")
    settings = Settings.from_environment()
    app.state.settings = settings
    sessions = SessionStore(settings.session_ttl_seconds)
    crm = CrmClient(settings.core_crm_base_url, settings.tool_token)
    trusted_crm = TrustedCrmClient(settings.core_crm_base_url, settings.trusted_action_token)
    if model is None:
        model = OllamaClient(settings.ollama_base_url, settings.ollama_model)
    chat = ChatService(crm, model)
    billing = BillingInvestigations(BillingCrmClient(settings.core_crm_base_url, settings.billing_read_token), model,
                                    choose_follow_up=choose_billing_follow_up)

    @app.middleware("http")
    async def set_correlation_id(request: Request, call_next):
        started = monotonic()
        request.state.correlation_id = _correlation_id(request.headers.get(CORRELATION_HEADER))
        record_interaction(request.url.path, request.method, request.state.correlation_id, started, None)
        try:
            response = await call_next(request)
        except Exception:
            record_interaction(request.url.path, request.method, request.state.correlation_id, started, 500)
            raise
        response.headers[CORRELATION_HEADER] = request.state.correlation_id
        if request.url.path.startswith(("/api/billing-investigations", "/api/manual/", "/api/workspace", "/api/catalog/")):
            response.headers["Cache-Control"] = "no-store"
        record_interaction(request.url.path, request.method, request.state.correlation_id, started, response.status_code)
        return response

    @app.exception_handler(AgentError)
    @app.exception_handler(InvestigationError)
    async def handle_agent_error(request: Request, error: AgentError | InvestigationError):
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
        status, payload = chat.turn(session, body.message, request.state.correlation_id)
        return JSONResponse(status_code=status, content=payload, headers={"Cache-Control": "no-store"})

    @app.get("/api/customers/{id}", summary="Select a customer from the current search")
    def select_customer(id: str, request: Request) -> JSONResponse:
        session = require_session(request)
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
        with session.lock:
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

    @app.get("/api/manual/customers/{id}", summary="Read a customer selected from this session's results")
    def manual_customer(id: str, request: Request) -> JSONResponse:
        session = require_session(request)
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
            if body.context_version != session.selection_epoch:
                raise AgentError(409, "STALE_CONTEXT", "Reload the workspace before selecting a resource.")
            if session.selected_customer_id is None or selected_id not in session.account_candidates:
                raise AgentError(404, "ACCOUNT_NOT_FOUND", "Choose an account offered for the selected customer.")
            account = session.account_candidates[selected_id]
            session.selected_account_id = selected_id
            session.selected_account_summary = account.copy()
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

    return app


app = create_app()
