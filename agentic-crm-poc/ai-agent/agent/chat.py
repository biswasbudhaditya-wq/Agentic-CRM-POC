import json
import logging
from time import monotonic
from uuid import UUID

from .crm_client import CrmInvalidResponse
from .tools import InvalidToolCall, OLLAMA_TOOLS, canonical_uuid, parse_tool_call

SYSTEM_PROMPT = """You assist a telecom CSR using the provided CRM tools. Propose one tool call per turn.
Use search_customer to find existing customers. A CSR must select a result before requesting details.
Use prepare_customer_creation to start a registration draft and update_customer_draft to edit the active draft.
Copy every explicitly supplied field, especially the customer's full name. Keep names and addresses separate.
Omit missing fields. A partial draft is allowed. Never guess an identity, phone number, or address.
For an address, use address.line1 for the street, address.city for the city, and address.countryCode for the two-letter country code.
The only other address fields are line2, region, and postalCode. Never use street, zipCode, or any field outside the schema.
Pass only components supplied in the current message. For a new registration, use only this message's customer details.
When the CSR supplies a correction or a missing field for the active draft, send only the changed attributes.
Customer creation and duplicate overrides require separate trusted actions. Do not claim they happened.
Use only session references provided in the system context. No tool call is needed for a request outside these tasks."""

LOGGER = logging.getLogger("uvicorn.error.crm_agent")


def _record_operation(operation, trace, started, outcome):
    LOGGER.info(json.dumps({
        "operation": operation,
        "correlationId": trace,
        "durationMs": round((monotonic() - started) * 1000, 2),
        "outcome": outcome,
    }))


class ChatService:
    def __init__(self, crm, model):
        self._crm = crm
        self._model = model

    def turn(self, session, message, trace):
        with session.lock:
            snapshot = session.chat_context()
        references = {name: snapshot[name] for name in ("selectedCustomerId", "draftId", "draftVersion")}
        references["transactionIds"] = snapshot["transactionIds"][-10:]
        messages = [
            {"role": "system", "content": SYSTEM_PROMPT + "\nSession references: " + json.dumps(references)},
            {"role": "user", "content": message},
        ]
        started = monotonic()
        try:
            call = parse_tool_call(self._model.chat(messages, OLLAMA_TOOLS))
        except Exception as error:
            _record_operation("ollama.chat", trace, started, type(error).__name__)
            raise
        _record_operation("ollama.chat", trace, started, "tool_proposed" if call else "no_tool")

        with session.lock:
            if session.expires_at <= monotonic():
                return 401, {"code": "SESSION_REQUIRED", "message": "Open a valid CSR session first.",
                             "correlationId": trace}
            if snapshot != session.chat_context():
                return 409, {"code": "CHAT_CONTEXT_CHANGED", "message": "The session changed. Retry the chat message.",
                             "correlationId": trace}
            if call is None:
                return 200, {"message": "I can search customers or prepare a registration draft.", "result": None}
            name, args = call
            started = monotonic()
            try:
                status, body = self._execute(session, name, args, trace)
            except Exception as error:
                _record_operation(name, trace, started, type(error).__name__)
                raise
            _record_operation(name, trace, started, status)
            return status, body

    def select_customer(self, session, customer_id, trace):
        with session.lock:
            candidates = session.customer_candidates
            if customer_id not in candidates and session.active_draft_id is not None:
                status, draft = self._crm.get_draft(session.active_draft_id, session.reference, trace)
                if status != 200 and status != 404:
                    return status, draft
                if status == 200 and draft["state"] in {"INCOMPLETE", "BLOCKED", "READY"}:
                    try:
                        candidates = {UUID(match["customer"]["id"]) for match in draft["validation"]["matches"]}
                    except (AttributeError, KeyError, TypeError, ValueError) as error:
                        raise CrmInvalidResponse from error
                    session.active_draft_version = draft["version"]
            if customer_id not in candidates:
                return 404, {"code": "CUSTOMER_NOT_FOUND", "message": "Select a customer from this session's results.",
                             "correlationId": trace}
            status, data = self._crm.get_customer(customer_id, session.reference, trace)
            if status == 200 and session.selected_customer_id != customer_id:
                session.set_customer_selection(customer_id, data)
            return status, data

    def _execute(self, session, name, args, trace):
        context = (session.reference, trace)
        if name == "search_customer":
            status, data = self._crm.search(args, *context)
            result_type = "CUSTOMER_SEARCH"
        elif name == "get_customer_details":
            customer_id = canonical_uuid(args["customerId"])
            if customer_id != session.selected_customer_id:
                raise InvalidToolCall("Choose a customer from the current search before requesting details.")
            status, data = self._crm.get_customer(customer_id, *context)
            result_type = "CUSTOMER_DETAIL"
        elif name == "check_creation_status":
            transaction_id = canonical_uuid(args["transactionId"])
            if transaction_id not in session.transaction_ids:
                raise InvalidToolCall("This transaction is not bound to the current session.")
            status, data = self._crm.get_transaction(transaction_id, *context)
            result_type = "CREATION_STATUS"
        else:
            status, data = self._draft_operation(session, name, args, context)
            result_type = "REGISTRATION_DRAFT"
        if status != 200:
            return status, data
        message = self._apply_result(session, result_type, data)
        return 200, {"message": message, "result": {"type": result_type, "data": data}}

    def _draft_operation(self, session, name, args, context):
        if name == "prepare_customer_creation":
            return self._crm.prepare_draft(args["attributes"], *context)
        draft_id = canonical_uuid(args["draftId"])
        if draft_id != session.active_draft_id:
            raise InvalidToolCall("This draft is not active in the current session.")
        if name == "get_draft_status":
            return self._crm.get_draft(draft_id, *context)
        if args["version"] != session.active_draft_version:
            raise InvalidToolCall("Read the active draft before updating its version.")
        return self._crm.update_draft(draft_id, args["version"], args["attributes"], *context)

    @staticmethod
    def _apply_result(session, result_type, data):
        try:
            if result_type == "CUSTOMER_SEARCH":
                items = data["items"]
                session.customer_candidates = {UUID(item["id"]) for item in items}
                session.set_customer_selection(None)
                if data["hasMore"]:
                    return "More results are available. Select a customer or refine the search."
                if items:
                    return "Select a customer to view their details."
                return "No customers matched the search."
            if result_type == "REGISTRATION_DRAFT":
                validation = data["validation"]
                missing = validation["missingFields"]
                invalid = [item["field"] for item in validation["fieldErrors"]]
                draft_id = UUID(data["draftId"])
                draft_version = data["version"]
                if session.active_draft_id != draft_id or session.active_draft_version != draft_version:
                    session.active_draft_id = draft_id
                    session.active_draft_version = draft_version
                    session.selection_epoch += 1
                if data["state"] == "BLOCKED":
                    return "Review the duplicate findings and any validation issues in the draft."
                if missing or invalid:
                    return "The draft needs attention: " + ", ".join(missing + invalid) + "."
                if data["state"] == "READY":
                    return "The draft is ready for CSR review."
                return "Core CRM returned the current draft status."
            if result_type == "CREATION_STATUS":
                return "Core CRM returned the recorded transaction result."
            return "Here are the selected customer's details."
        except (AttributeError, KeyError, TypeError, ValueError) as error:
            raise CrmInvalidResponse from error
