"""Bounded contextual scope/customer assistance.

Customer/inventory reads are deterministic. Registration uses an isolated legacy
draft capability. No trusted customer/order confirmation tool is exposed here;
never import the experimental classifier.
"""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime, timezone, timedelta
import hashlib
import json
import re
import logging
from threading import BoundedSemaphore
from time import monotonic
from uuid import UUID, uuid4

from .crm_client import CrmInvalidResponse, CrmUnavailable
from .contextual_customers import draft_record, subscription_record
from .ollama_client import ModelUnavailable, ModelInvalidResponse, OllamaClient
from .tools import InvalidToolCall
from .chat import ChatService
from .contextual_commercial import ContextualCommercial
from .product_advisor import AdvisorError
from .billing_crm import BillingUnavailable, InvalidBillingResponse, BillingRejected
from .contextual_investigations import ContextualInvestigations
from .billing_rules import BillingRuleError
from .billing_investigation import InvestigationError
from .order_investigation import OrderInvestigationError
from .contextual_continuity import ContextualContinuity,PLAN_ACTIVE_SECONDS,PLAN_TOTAL_READS

class ContextualError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message

def reject(code, message, status=409):
    raise ContextualError(status, code, message)

LABELS = {"CUSTOMER": "Customer details and accounts", "CUSTOMER_SEARCH":"Find a customer", "REGISTRATION":"Customer registration", "SUBSCRIPTIONS":"Subscription inventory", "PRODUCT": "Product advice",
          "INVOICE": "Invoice query", "BILLING": "Billing investigation", "ORDER": "Order assistance",
          "CATALOG": "General catalog facts"}
ACCOUNT_DOMAINS = {"PRODUCT", "INVOICE", "BILLING", "ORDER", "SUBSCRIPTIONS"}
WRITE = re.compile(r"\b(refund\w*|credit\w*|paid|pay(?:ment|ments)?|activat\w*|retry|amend\w*)\b|\b(?:cancel|submit|confirm)\b.{0,24}\border\b", re.I)
BARE = re.compile(r"^(yes|no|confirm|cancel|do it|the other one|same as before)[.!?\s]*$", re.I)

from .contextual_intent import normalize, action_text, product_objective, customer_lookup_criteria
from .catalog_lookup import catalog_request, catalog_references


def classify(message):
    """Conservative deterministic proposals; uncertain/multi-domain => choice."""
    message = normalize(message)
    if BARE.fullmatch(message.strip()): return None
    if re.search(r"\borders?\b|\b(?:ORD|ORDER)-\d{6,}\b",message,re.I) and re.search(r"\b(why|show|check|explain|status|investigate)\b",message,re.I) and re.search(r"\b(activation|activated|activating)\b",message,re.I) and not re.search(r"\b(activate|retry|cancel|submit|amend\w*|refund\w*|pay\w*|credit\w*|and|also|then|bills?|invoices?|products?|recommend\w*|suggest\w*)\b",message,re.I):return "ORDER"
    if WRITE.search(action_text(message)): return "UNSUPPORTED"
    if re.search(r"\b(create|add|cancel|amend)\b.*\b(subscription|line)\b",message,re.I) and not re.search(r"\b(suggest|recommend)\b",message,re.I):return "UNSUPPORTED"
    registration = re.search(r"\b(register\w*|registration|draft)\b|\b(?:create|prepare|start)\s+(?:(?:a|another|new)\s+){0,2}customer\b",message,re.I)
    if registration:
        if re.search(r"\b(and|then|also)\b",message,re.I) and re.search(r"\b(suggest|recommend)\b.*\b(plan|product|line)\b",message,re.I):return None
        return "REGISTRATION"
    if product_objective(message): return "PRODUCT"
    if catalog_references(message) and re.search(r'\b(?:eligible|eligibility|qualif\w*|afford\w*|suitable)\b',message,re.I) and not re.search(r'\b(?:invoices?|bills?|orders?|subscriptions?)\b',message,re.I):return "PRODUCT"
    if catalog_request(message): return "CATALOG"
    if re.search(r"\b(bill\w*|invoices?|charges?)\b",message,re.I) and re.search(r"\b(incorrect|unexpected|unauthori[sz]ed|discrepanc\w*|issues?|problems?|unexplained)\b|\bwent\s+(up|down)\b",message,re.I) and not re.search(r"\b(suggest\w*|recommend\w*)\b",message,re.I):return "BILLING"
    if re.search(r"\b(invoices?|bills?|charges?|tax)\b",message,re.I) and not re.search(r"\b(increase\w*|compar\w*|investigat\w*|evidence|why|without|excluding|disput\w*|wrong|higher|decreas\w*|unchanged)\b",message,re.I) and not re.search(r"\b(suggest\w*|recommend\w*|cheaper)\b",message,re.I):return "INVOICE"
    if re.search(r"\bsubscriptions?\b|\bPRD-\d{6,}\b",message,re.I) and not re.search(r"\b(suggest\w*|recommend\w*|needs?|wants?|cheaper)\b",message,re.I):return "SUBSCRIPTIONS"
    if re.search(r"\b(?:find|search|locate|look up)\b.*\b(customer|CRM-\d{6})\b",message,re.I):return "CUSTOMER_SEARCH"
    groups = [
        ("PRODUCT", r"\b(suggest\w*|recommend\w*|needs?|wants?|cheaper|looking for)\b.*\b(plan|product|line|gb|subscription)\b"),
        ("BILLING", r"\b(why|explain|investigat\w*|evidence|compar\w*|without|excluding|disput\w*|wrong|increas\w*|decreas\w*|higher|unchanged)\b.*\b(bill\w*|invoice\w*|charg\w*|roaming|tax|ott)\b|\bbill\w*\b.*\b(increas\w*|wrong|higher|evidence)\b"),
        ("INVOICE", r"\b(invoice|bill)\b|\bP2-INV-\d{2}-\d{6}\b"),
        ("ORDER", r"\borders?\b|\b(?:ORDER|ORD)-\d{6,}\b"),
        ("CUSTOMER", r"\b(customer|register\w*|registration|accounts|subscriptions|profile)\b"),
        ("CATALOG", r"\b(catalog|offering|POST-\d+|PRE-\d+)\b"),
    ]
    matches = [label for label, pattern in groups if re.search(pattern, message, re.I)]
    if "BILLING" in matches and "INVOICE" in matches: matches.remove("INVOICE")
    if len(matches)>1 and "CUSTOMER" in matches and not re.search(r"\b(?:find|search|register|create)\s+(?:(?:a|the|new)\s+)?customer\b",message,re.I):
        matches.remove("CUSTOMER")
    if len(matches) > 1 and re.search(r"\b(and|also|then)\b", message, re.I): return None
    return next((label for label in ["PRODUCT", "BILLING", "INVOICE", "ORDER", "CATALOG", "CUSTOMER"] if label in matches),
                "CUSTOMER_SEARCH" if customer_lookup_criteria(message) else None)

def named_scope(message):
    message = normalize(message)
    refs = re.findall(r"\bCRM-\d{6}\b", message, re.I)
    accounts = re.findall(r"\bBA-\d{6}\b", message, re.I)
    if len(set(x.upper() for x in refs)) > 1 or len(set(x.upper() for x in accounts)) > 1:
        return {"ambiguous": True}
    # Only narrow explicit name shapes. Ambiguous prose gets an inline identity question.
    match = re.search(r"\bcustomer\s+([^\W\d_][\w' -]{0,119}?)(?=\s+(?:wants?|needs?|would|requires?|is|has|asks?)\b|[,.!?]|$)",message,re.I)
    if not match:
        match=re.search(r"\bfor\s+([^\W\d_][\w' -]{0,119}?)(?=\s+(?:who|wants?|needs?|would|requires?|with|on)\b|[,.!?]|$)|\b([^\W\d_][\w'-]*(?:\s+[^\W\d_][\w'-]*){0,2})['’]s\b",message,re.I)
    lookup=customer_lookup_criteria(message)
    name=next((x.strip() for x in match.groups() if x),None) if match else None
    if lookup:
        name=lookup.get("name")
    if name and (re.match(r"CRM-\d{6}\b",name,re.I) or name.split()[0].casefold() in {"january","jan","february","feb","march","mar","april","apr","may","june","jun","july","jul","august","aug","september","sep","october","oct","november","nov","december","dec","profile","details","account","accounts","subscription","subscriptions","the","a","with","who","whose","that","this","is","are","was","willing","invoice","bill","roaming","tax","ott","billing","data","monthly","postpaid","prepaid"}):name=None
    return {"customerRef": refs[0].upper() if refs else None, "accountRef": accounts[0].upper() if accounts else None,
            "name": name, "type": "POSTPAID" if re.search(r"\bpostpaid\b",message,re.I) else
            "PREPAID" if re.search(r"\bprepaid\b",message,re.I) else None}

@dataclass
class Run:
    id: str
    original: str
    context: int
    deadline: float
    version: int = 1
    state: str = "RUNNING"
    domain: str | None = None
    cards: list = field(default_factory=list)
    offers: dict = field(default_factory=dict)
    receipts: dict = field(default_factory=dict)
    turns: int = 1
    reads: int = 0
    busy: bool = True
    expires: float = field(default_factory=lambda: monotonic()+900)
    expires_at: str = field(default_factory=lambda: (datetime.now(timezone.utc)+timedelta(minutes=15)).isoformat())
    criteria: dict | None = None
    account_cursor: str | None = None
    seen_cursors: set = field(default_factory=set)
    requested: dict = field(default_factory=dict)
    awaiting: str | None = None
    draft_ack: bool = False
    draft_binding: tuple | None = None
    registration_message: str | None = None
    customer_detail: dict | None = None
    mode: str = "DETERMINISTIC"
    invoice_query: dict | None = None
    invoice_seen: set = field(default_factory=set)
    advisory_binding: tuple | None = None
    advisory_ack: bool = False
    product_message: str | None = None
    billing_request: dict | None = None
    billing_override: bool = False
    diagnostic_models: int = 0
    order_cursors: set = field(default_factory=set)
    active_message: str | None = None
    steps: list = field(default_factory=list)
    step_index: int = 0
    completed_cards: list = field(default_factory=list)
    history: list = field(default_factory=list)
    pending_task: dict | None = None
    active_seconds: float = 0
    total_reads: int = 0
    turn_started: float = field(default_factory=monotonic)
    model_calls: int = 0
    turn_model_start: int = 0
    cancel_action_id: str | None = None
    side_read: bool = False
    reference_cards: list = field(default_factory=list)
    registration_write_started: bool = False
    registration_reason: str | None = None
    correlation_id: str | None = None

    @property
    def message(self):return self.active_message or self.original

class ContextualAssistance(ContextualCommercial,ContextualInvestigations,ContextualContinuity):
    def __init__(self, crm, before_selection=lambda session, trace: None, registration=None, *, billing=None, advisor=None, model=None, enabled=True):
        self.crm, self.before_selection = crm, before_selection
        self.registration=registration
        self.billing,self.advisor=billing,advisor
        self.model=model
        self.enabled=enabled
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="crm-contextual")
        self.slots = BoundedSemaphore(4)

    def close(self): self.pool.shutdown(wait=True, cancel_futures=True)

    def _check(self, session, run=None, context=None):
        if session.expires_at <= monotonic(): reject("SESSION_REQUIRED", "Open a valid CSR session first.", 401)
        if context is not None and session.selection_epoch != context:
            reject("STALE_CONTEXT", "Customer or account changed. Review the current context before continuing.")
        if run:
            if run.expires <= monotonic():
                run.state, run.busy, run.offers, run.cards = "EXPIRED", False, {}, []
                reject("RUN_EXPIRED", "This assistance expired. Start a new request.", 404)
            if session.selection_epoch != run.context:
                run.state, run.busy, run.offers, run.cards = "FAILED", False, {}, []
                reject("STALE_CONTEXT", "Customer or account changed. Start again in the current context.")

    def _owned(self, session, run_id):
        self._check(session)
        run = session.contextual_runs.get(run_id)
        if not run: reject("RESOURCE_NOT_FOUND", "Assistance not found in this session.", 404)
        self._check(session, run)
        return run

    def _scope(self, session):
        return {"contextVersion": session.selection_epoch,
                "customerRef": (session.selected_customer_summary or {}).get("customerRef"),
                "accountRef": (session.selected_account_summary or {}).get("accountRef")}

    def _working(self, session, run):
        self._check(session, run)
        if not self.enabled:reject("CAPABILITY_DISABLED","Contextual assistance is disabled. Use existing CRM workflows; trusted recovery remains separate.",503)
        if run.state == "CANCELLED" or not run.busy:
            reject("RUN_CANCELLED", "Assistance was stopped.")
        if run.steps and run.active_seconds+monotonic()-run.turn_started>=PLAN_ACTIVE_SECONDS:
            reject("PLAN_LIMIT","This linked request reached its total processing budget; completed steps are retained.",504)

    def _card(self, run, title, summary, kind="LIMITATION", data=None):
        run.cards = [{"cardId": str(uuid4()), "kind": kind, "title": title, "summary": summary,
                      "data": data or {"code": "CLARIFICATION", "nextStep": summary}}]

    def _offer(self, run, kind, label, choices=None, payload=None):
        action_id = str(uuid4())
        if kind=="CANCEL_ASSISTANCE":run.cancel_action_id=action_id
        offered = {str(uuid4()): item for item in (choices or [])}
        run.offers[action_id] = {"kind": kind, "label": label, "choices": offered, "payload": payload}

    def _view(self, session, run, trace):
        scope = self._scope(session)
        publishing = run.busy and run.state not in {"CANCELLED","EXPIRED"}
        offers={run.cancel_action_id:{"kind":"CANCEL_ASSISTANCE","label":"Stop assistance","choices":{}}} if publishing and run.cancel_action_id else run.offers
        visible_cards = ([c for c in run.cards if c["kind"]=="LIMITATION" and c.get("data",{}).get("code")=="MODEL_LOADING"]
                         if publishing else run.cards)
        value={"runId": run.id, "version": run.version, "scope": scope, "originalMessage": run.original, "activeMessage":run.message,
                "state": "RUNNING" if publishing else run.state, "assignedMode": "CONTEXTUAL", "actualMode": self._execution_mode(run),
                "expiresAt": run.expires_at, "correlationId": run.correlation_id or trace,
                "cards": [{**deepcopy(c), "scope": scope, "sourceReferences": [x for x in [scope["customerRef"],scope["accountRef"],c.get("data",{}).get("invoice",{}).get("invoiceRef")] if x],
                           "sourceRevision": c.get("data",{}).get("catalogRevision"), "status": "REVIEW_REQUIRED" if run.state.startswith("NEEDS") else "VERIFIED" if c["kind"] in {"CUSTOMER_DETAIL","ACCOUNT_LIST","SUBSCRIPTION_LIST","SUBSCRIPTION_DETAIL","INVOICE_DETAIL","INVOICE_LIST","CATALOG_FACTS","PRODUCT_RESULTS"} else "UNAVAILABLE",**self._investigation_metadata(c,scope)} for c in visible_cards],
                "plan":self._plan_view(run), "actions": [{"actionId": key, "kind": value["kind"], "label": value["label"], "expiresAt": run.expires_at,
                    "choices": [{"choiceId": key2, "label": item["label"]} for key2,item in value["choices"].items()]}
                    for key,value in offers.items()]}
        if len(json.dumps(value,ensure_ascii=True).encode())>262144:
            value.update(state="FAILED",cards=[{"cardId":str(uuid4()),"kind":"LIMITATION","title":"Result exceeds the display limit","summary":"Use a paginated domain view; no result was silently truncated.","data":{"code":"RESULT_SIZE_LIMIT","nextStep":"Use the scoped domain detail view."},"scope":scope,"status":"UNAVAILABLE","sourceReferences":[],"sourceRevision":None}],actions=[])
            run.state,run.cards,run.offers="FAILED",deepcopy(value['cards']),{}
        return value

    @staticmethod
    def _investigation_metadata(card,scope):
        if card['kind']=='ORDER_LIST':return {'status':'VERIFIED'}
        if card['kind']=='ORDER_ASSISTANCE':
            order=card['data']['order'];diagnosis=card['data']['diagnosis']
            return {'sourceReferences':[scope['customerRef'],scope['accountRef'],order['orderRef']],
                    'sourceRevision':str(order['version']),'status':diagnosis['status'] if diagnosis and diagnosis['status'] in {'PARTIAL','INCONCLUSIVE'} else 'VERIFIED'}
        if card['kind']=='BILLING_ANALYSIS':
            a=card['data']['analysis'];c=a['comparison'];status='INCONCLUSIVE' if not c or a['status']=='INCONCLUSIVE' else 'PARTIAL' if a['status']=='PARTIAL' or a['gaps'] or a['unexplainedDelta'] not in {'0.00'} or card['data']['quality']!='DETERMINISTIC_VALIDATED_EVIDENCE' else 'VERIFIED'
            return {'sourceRevision':card.get('sourceRevision'), 'sourceReferences':[scope['customerRef'],scope['accountRef']]+([c['previous']['invoiceRef'],c['current']['invoiceRef']] if c else []),'status':status}
        return {}

    @staticmethod
    def _execution_mode(run):
        modes={s.get('mode') for s in run.steps if s.get('mode')}|{run.mode}
        return 'MIXED' if 'AI_ASSISTED' in modes and 'DETERMINISTIC' in modes else run.mode

    def get(self, session, run_id, trace):
        with session.lock: return self._view(session, self._owned(session, run_id), trace)

    def _fingerprint(self, body): return hashlib.sha256(json.dumps(body,sort_keys=True).encode()).hexdigest()

    def _replay(self, run, key, body):
        receipt = run.receipts.get(key)
        if receipt:
            if receipt[0] != self._fingerprint(body): reject("REQUEST_CONFLICT", "This request identifier belongs to different input.")
            return deepcopy(receipt[1])

    def _queue(self, session, run, trace, work):
        if not self.slots.acquire(blocking=False): reject("ASSISTANT_BUSY", "Assistance is busy. Try again shortly.", 429)
        try: self.pool.submit(self._work, session, run, trace, work)
        except Exception:
            self.slots.release()
            raise

    def _read(self, session, run, trace, method, *args, **kwargs):
        if method not in {"search","get_customer","list_accounts","get_draft","list_subscriptions","get_subscription"}:
            reject("READ_NOT_ALLOWED","This scope capability permits customer/account reads only.",403)
        with session.lock:
            self._check(session, run)
            if method in {"list_subscriptions","get_subscription"} and (len(args)<2 or args[0]!=session.selected_customer_id or args[1]!=session.selected_account_id):
                reject("READ_NOT_ALLOWED","Read only subscriptions in the verified current account.",403)
            if method=="get_draft" and (not args or args[0]!=session.active_draft_id):
                reject("READ_NOT_ALLOWED","Read the active owned draft only.",403)
            if run.state == "CANCELLED": reject("RUN_CANCELLED", "Assistance was stopped.")
            remaining = run.deadline - monotonic()
            if remaining <= 0 or run.reads >= 8: reject("READ_LIMIT", "Assistance reached its read/time limit.", 504)
            if run.steps and run.total_reads+run.reads>=PLAN_TOTAL_READS:reject("PLAN_LIMIT","The linked request reached its total read budget.",504)
            run.reads += 1
        result = getattr(self.crm, method)(*args, session.reference, trace, timeout=min(3,remaining), **kwargs)
        with session.lock:
            self._check(session, run)
            if run.state == "CANCELLED": reject("RUN_CANCELLED", "Assistance was stopped.")
            if monotonic() > run.deadline: reject("READ_LIMIT", "Assistance reached its time limit.", 504)
        status, payload = result
        if status != 200:
            raise ContextualError(status, "SCOPE_UNAVAILABLE", "Core CRM could not verify the requested scope.")
        return payload

    def start(self, session, body, trace):
        with session.lock:
            self._check(session)
            for old in session.contextual_runs.values():
                if body["clientRequestId"] in old.receipts:
                    self._check(session, old)
                    return self._replay(old,body["clientRequestId"],body), False
            self._check(session,context=body["contextVersion"])
            if not self.enabled:reject("CAPABILITY_DISABLED","Contextual assistance is disabled. Use the existing CRM workflows.",503)
            if any(r.busy for r in session.contextual_runs.values()): reject("RUN_IN_PROGRESS", "Wait for or stop current assistance.")
            if len(session.contextual_runs) >= 32: reject("SESSION_LIMIT", "This demo session reached its assistance limit.", 429)
            run = Run(str(uuid4()),body["message"],session.selection_epoch,monotonic()+30)
            run.correlation_id=trace
            run.domain, run.requested = classify(run.message), named_scope(run.message)
            self._init_plan(run)
            self._offer(run,"CANCEL_ASSISTANCE","Stop assistance")
            view = self._view(session,run,trace)
            run.receipts[body["clientRequestId"]] = (self._fingerprint(body),view)
            session.contextual_runs[run.id] = run
            try: self._queue(session,run,trace,lambda: self._resolve(session,run,trace))
            except ContextualError:
                del session.contextual_runs[run.id]
                raise
            return view, True

    def _work(self, session, run, trace, work):
        processing_started=monotonic()
        failure_code = None
        try:
            work()
            self._advance_plan(session,run,trace)
        except (ContextualError,CrmUnavailable,CrmInvalidResponse,ModelUnavailable,ModelInvalidResponse,InvalidToolCall,AdvisorError,BillingUnavailable,InvalidBillingResponse,BillingRejected,BillingRuleError,InvestigationError,OrderInvestigationError) as error:
            with session.lock:
                if run.state == "CANCELLED" or session.selection_epoch != run.context or session.expires_at <= monotonic():
                    run.offers, run.cards = {}, []
                else:
                    run.offers = {}
                    run.state = "FAILED"
                    code = error.code if isinstance(error,(ContextualError,AdvisorError,BillingRejected,BillingRuleError,InvestigationError,OrderInvestigationError)) else "CRM_UNAVAILABLE" if isinstance(error,(CrmUnavailable,BillingUnavailable)) else "REGISTRATION_UNAVAILABLE" if isinstance(error,(ModelUnavailable,ModelInvalidResponse,InvalidToolCall)) else "INVALID_CORE_RESPONSE"
                    if run.domain=="REGISTRATION":
                        if isinstance(error,ModelUnavailable):code=error.reason
                        elif isinstance(error,ModelInvalidResponse):code="INVALID_MODEL_RESPONSE"
                        elif isinstance(error,InvalidToolCall):code="INVALID_REGISTRATION_PROPOSAL"
                        if isinstance(error,CrmUnavailable) and error.may_have_received_request:code="DRAFT_OUTCOME_UNVERIFIED"
                        self._card(run,"Registration assistance could not complete", "A customer has not been confirmed by this assistant. Review the existing registration form; draft writes are not retried automatically.",data={"code":code,"nextStep":"Use the registration form or reload the owned draft. Do not assume an uncertain draft save succeeded."})
                        self._offer(run,"OPEN_REGISTRATION","Open registration review")
                    else:
                        title = "Core CRM is unavailable" if code == "CRM_UNAVAILABLE" else "Assistance reached its read/time limit" if code in {"READ_LIMIT","PLAN_LIMIT"} else LABELS.get(run.domain, "Scope") + " could not complete"
                        detail = error.message if isinstance(error,(ContextualError,AdvisorError)) else "The dependency could not return verified data. No business action was submitted by this assistance request."
                        self._card(run,title,detail,data={"code":code,"nextStep":"Retry this read explicitly, review the current context or use the manual workflow."})
                        self._offer(run,"RETRY_READ","Retry scope read")
                    failure_code = code
        except Exception:
            with session.lock:
                run.offers={}
                if run.state=="CANCELLED" or session.selection_epoch!=run.context or session.expires_at<=monotonic():
                    run.cards=[]
                else:
                    run.state="FAILED"
                    self._card(run,"Assistance unavailable","Verify the current registration draft before retrying." if run.domain=="REGISTRATION" else "Use manual CRM. No business action was performed.",data={"code":"INTERNAL_ERROR","nextStep":"Use manual CRM."})
        finally:
            with session.lock:
                if run.state=="FAILED":self._plan_failure(run)
                elapsed=monotonic()-run.turn_started
                run.active_seconds+=elapsed;run.total_reads+=run.reads
                run.busy=False;run.version+=1
                models=run.model_calls-run.turn_model_start
                logging.getLogger("uvicorn.error.crm_contextual").info(json.dumps({"operation":"contextual_turn","eventType":"COMPLETED","correlationId":trace,"runId":run.id,"assignedMode":"CONTEXTUAL","actualMode":"MIXED" if models and run.reads else "AI_ASSISTED" if models else "DETERMINISTIC","runMode":self._execution_mode(run),"outcome":run.state,"reason":failure_code or run.registration_reason,"durationMs":round(elapsed*1000,2),"queueMs":round((processing_started-run.turn_started)*1000,2),"processingMs":round((monotonic()-processing_started)*1000,2),"coreReadBudgetUsed":run.reads,"modelCalls":models,"modelCallsTotal":run.model_calls,"steps":len(run.steps)}))
            self.slots.release()

    @staticmethod
    def _customer(value):
        try:
            UUID(value["id"])
            if not re.fullmatch(r"CRM-\d{6}",value["customerRef"]) or not all(isinstance(value[k],str) and len(value[k])<=200 for k in ["fullName","mobileMasked"]): raise ValueError
            return {k:value[k] for k in ["id","customerRef","fullName","mobileMasked"]}
        except (KeyError,ValueError,TypeError): raise CrmInvalidResponse from None

    @staticmethod
    def _accounts(payload):
        try:
            if not isinstance(payload["items"],list) or len(payload["items"])>20 or not (payload["nextCursor"] is None or isinstance(payload["nextCursor"],str) and len(payload["nextCursor"])<=2048): raise ValueError
            for item in payload["items"]:
                UUID(item["id"])
                if not re.fullmatch(r"BA-\d{6}",item["accountRef"]) or item["type"] not in {"PREPAID","POSTPAID"} or item["status"] not in {"ACTIVE","INACTIVE"} or type(item["isDefault"]) is not bool or type(item["version"]) is not int or item["version"]<1: raise ValueError
            return payload["items"],payload["nextCursor"]
        except (KeyError,ValueError,TypeError): raise CrmInvalidResponse from None

    def _resolve(self, session, run, trace):
        with session.lock:
            self._working(session,run)
            if run.domain == "UNSUPPORTED":
                run.state,run.offers="COMPLETED",{}
                self._card(run,"Action requires its supported CRM workflow","Assistance cannot refund, pay, credit, activate, retry, cancel or submit orders. No business action was performed.",data={"code":"UNSUPPORTED_ACTION","nextStep":"Use the supported explicit CRM workflow."})
                return
            if not run.domain:
                run.state,run.offers="NEEDS_DETAILS",{}
                self._card(run,"Which objective should we handle?","Choose one workflow. The original request is retained; no objective is silently dropped.")
                self._offer(run,"CHOOSE_CAPABILITY","Choose workflow",[{"label":v,"domain":k} for k,v in LABELS.items()])
                return
            if run.requested.get("ambiguous"):
                run.awaiting="CUSTOMER";run.state,run.offers="NEEDS_SCOPE",{}
                self._card(run,"Choose one customer context","This request names multiple contexts. Enter one customer reference to continue; no scope is inferred.")
                return
            if session.active_draft_id and not run.draft_ack and run.domain in {"CUSTOMER","CUSTOMER_SEARCH","SUBSCRIPTIONS","REGISTRATION"} and not (run.domain=="REGISTRATION" and re.search(r"\b(status|review|show|read)\b",run.message,re.I)):
                run.state,run.offers="NEEDS_DETAILS",{}
                run.draft_binding=(str(session.active_draft_id),session.active_draft_version)
                self._card(run,"A registration draft is already active","Keep the current draft while reading customer data, review/edit it, or explicitly prepare a separate draft. Existing drafts are never silently replaced.")
                options=[{"label":"Review current draft","mode":"STATUS"}]
                if run.domain=="REGISTRATION":options += [{"label":"Continue editing this draft","mode":"CONTINUE"},{"label":"Prepare a separate new draft","mode":"NEW"}]
                else:options += [{"label":"Continue customer read, keep draft","mode":"KEEP"}]
                self._offer(run,"RESOLVE_DRAFT","Choose how to continue",options)
                return
        if run.domain=="REGISTRATION":return self._registration(session,run,trace,"NEW")
        if run.domain=="CUSTOMER_SEARCH":return self._find_customer(session,run,trace)
        if run.domain=="CATALOG":return self._catalog(session,run,trace)
        with session.lock:
            self._working(session,run)
            current = deepcopy(session.selected_customer_summary)
            requested = run.requested
            conflict = current and (requested.get("customerRef") and requested["customerRef"]!=current["customerRef"] or
                requested.get("name") and requested["name"].casefold().split()!=current["fullName"].casefold().split()[:len(requested["name"].split())])
            if conflict:
                run.state,run.offers="NEEDS_SCOPE",{}
                self._card(run,"Customer context differs","This request names another customer. Explicitly keep the current customer or search the requested one.")
                self._offer(run,"RESOLVE_CONFLICT","Choose customer context",[{"label":"Keep current customer","keep":True},{"label":"Find requested customer","keep":False}])
                return
        if not current:
            return self._find_customer(session,run,trace)
        detail=self._read(session,run,trace,"get_customer",UUID(current["id"]))
        verified=self._customer(detail)
        if verified!=current or (run.domain!="CUSTOMER" and detail.get("status")!="ACTIVE"): raise CrmInvalidResponse
        run.customer_detail=detail
        if run.domain=="CUSTOMER":return self._customer_facts(session,run,trace)
        if run.domain not in ACCOUNT_DOMAINS: return self._ready_locked(session,run)
        return self._find_accounts(session,run,trace)

    def _find_customer(self, session, run, trace):
        run.awaiting="CUSTOMER"
        criteria = run.criteria or ({"customerRef":run.requested["customerRef"]} if run.requested.get("customerRef") else
                                  {"name":run.requested["name"]} if run.requested.get("name") else None)
        if not criteria:
            with session.lock:
                self._working(session,run);run.state,run.offers="NEEDS_SCOPE",{}
                self._card(run,"Which customer?","Enter a customer name or CRM reference below. Your original request is retained.")
            return
        result=self._read(session,run,trace,"search",criteria)
        run.criteria=criteria
        try:
            if type(result["hasMore"]) is not bool or not isinstance(result["items"],list) or len(result["items"])>20: raise CrmInvalidResponse
            items=[self._customer(x) for x in result["items"]]
        except (KeyError,TypeError): raise CrmInvalidResponse from None
        with session.lock:
            self._working(session,run);run.state,run.offers="NEEDS_SCOPE",{}
            self._card(run,"Choose customer" if items else "No customer matched", "Select an offered customer explicitly. Refine the name/reference if needed." + (" More matches exist; refine the search." if result["hasMore"] else ""),kind="CUSTOMER_CHOICES",data={"items":[{"reference":x["customerRef"],"label":x["fullName"]} for x in items],"hasMore":result["hasMore"]})
            if items: self._offer(run,"SELECT_CUSTOMER","Choose customer",[{"label":x["fullName"]+" · "+x["customerRef"],"customer":x} for x in items])

    def _find_accounts(self, session, run, trace, cursor=None):
        run.awaiting="ACCOUNT"
        with session.lock:
            self._check(session,run);customer=session.selected_customer_id; selected=deepcopy(session.selected_account_summary)
        seen=set();pages=0;offered=[];next_cursor=cursor
        # Revalidate an out-of-page selected account before reuse, within read budget.
        while True:
            result=self._read(session,run,trace,"list_accounts",customer,cursor=next_cursor)
            items,next_cursor=self._accounts(result);offered.extend(items);pages+=1
            requested=run.requested
            valid=[x for x in items if x["status"]=="ACTIVE" and (not requested.get("type") or x["type"]==requested["type"])]
            found=next((x for x in valid if selected and x["id"]==selected["id"] and
                        (not requested.get("accountRef") or x["accountRef"]==requested["accountRef"])),None)
            if found:
                if any(found[k]!=selected.get(k) for k in ["id","accountRef","type","status","isDefault","version"]):
                    break  # Offer the changed record for explicit review; never silently refresh scope.
                with session.lock:
                    self._check(session,run)
                    if session.selected_account_id!=UUID(found["id"]):reject("STALE_CONTEXT","Account changed.")
                return self._dispatch_domain(session,run,trace)
            if not selected or cursor or not next_cursor or pages>=4:break
            if next_cursor in seen:raise CrmInvalidResponse
            seen.add(next_cursor)
        with session.lock:
            self._working(session,run);run.state,run.offers="NEEDS_SCOPE",{}
            run.account_cursor=next_cursor
            valid=[x for x in offered[-20:] if x["status"]=="ACTIVE" and (not run.requested.get("type") or x["type"]==run.requested["type"]) and
                   (not run.requested.get("accountRef") or x["accountRef"]==run.requested["accountRef"])]
            self._card(run,"Choose billing account" if valid else "No compatible account on this page","Choose a verified offered account. No default/first account is assumed. Your request is retained.",kind="ACCOUNT_CHOICES",data={"items":[{"reference":x["accountRef"],"label":x["type"]} for x in valid],"hasMore":next_cursor is not None})
            if valid:self._offer(run,"SELECT_ACCOUNT","Choose account",[{"label":x["accountRef"]+" · "+x["type"],"account":x} for x in valid])
            if next_cursor:self._offer(run,"MORE_ACCOUNTS","Load more accounts",payload=next_cursor)

    def _ready_locked(self,session,run):
        with session.lock:
            self._check(session,run);return self._ready(session,run)

    def _dispatch_domain(self,session,run,trace):
        run.awaiting=None
        if run.domain=="SUBSCRIPTIONS":return self._subscriptions(session,run,trace)
        if run.domain=="INVOICE" and self.billing:return self._invoices(session,run,trace)
        if run.domain=="BILLING" and self.billing:return self._billing_issue(session,run,trace)
        if run.domain=="ORDER" and self.model is not None:return self._orders(session,run,trace)
        if run.domain=="PRODUCT" and self.advisor:return self._product(session,run,trace)
        return self._ready_locked(session,run)

    def _ready(self,session,run):
        self._working(session,run)
        run.state,run.offers="COMPLETED",{}
        summary="Required context is verified for this request. Continue with the relevant workspace tool for its answer."
        if run.domain=="CATALOG":summary="General catalog facts do not require a customer selection. No personal eligibility has been checked; continue with the catalog workspace."
        self._card(run,"Context ready · "+LABELS[run.domain],summary,data={"code":"DOMAIN_NOT_CONNECTED","nextStep":"Use the existing "+LABELS[run.domain]+" workspace tool. Your original request is retained here."})

    def _customer_facts(self,session,run,trace,cursor=None):
        if re.search(r"\baccounts?\b",run.message,re.I):
            result=self._read(session,run,trace,"list_accounts",session.selected_customer_id,cursor=cursor)
            items,next_cursor=self._accounts(result)
            with session.lock:
                self._working(session,run);run.state,run.offers="COMPLETED",{}
                self._card(run,"Billing accounts", "Accounts belong to the verified customer. No account was created or selected.",kind="ACCOUNT_LIST",data={"items":items,"nextCursor":next_cursor})
                if next_cursor:self._offer(run,"MORE_CUSTOMER_ACCOUNTS","Load more customer accounts",payload=next_cursor)
        else:
            with session.lock:
                self._working(session,run);run.state,run.offers="COMPLETED",{}
                self._card(run,"Customer details", "Verified customer information from Core CRM.",kind="CUSTOMER_DETAIL",data={"customer":deepcopy(run.customer_detail)})

    def _subscriptions(self,session,run,trace,cursor=None):
        customer,account=session.selected_customer_id,session.selected_account_id
        result=self._read(session,run,trace,"list_subscriptions",customer,account,cursor=cursor)
        try:
            if not isinstance(result["items"],list) or len(result["items"])>20 or not (result["nextCursor"] is None or isinstance(result["nextCursor"],str) and len(result["nextCursor"])<=2048):raise ValueError
            items=[subscription_record(x,customer,account) for x in result["items"]]
        except (KeyError,ValueError,TypeError):raise CrmInvalidResponse from None
        requested=re.search(r"\bPRD-\d{6,}\b",run.message,re.I)
        if requested:items=[x for x in items if x["productRef"]==requested[0].upper()]
        with session.lock:
            self._working(session,run);run.state,run.offers="COMPLETED",{}
            self._card(run,"Subscription inventory", "Choose a subscription to view its agreed products and prices." if items else "No matching subscription is recorded on this page for this account.",kind="SUBSCRIPTION_LIST",data={"items":items,"nextCursor":result["nextCursor"]})
            if items:self._offer(run,"READ_SUBSCRIPTION","View subscription",[{"label":x["productRef"]+" · "+x["status"],"subscription":{"id":x["id"],"version":x["version"]}} for x in items])
            if result["nextCursor"]:self._offer(run,"MORE_SUBSCRIPTIONS","Load more subscriptions",payload=result["nextCursor"])

    def _draft_card(self,session,run,value):
        run.context=session.selection_epoch;run.state,run.offers="NEEDS_REVIEW",{}
        run.draft_binding=(value["draftId"],value["version"])
        self._card(run,"Registration draft · "+value["state"],"Review the exact draft, duplicate findings and validation below. A separate explicit registration confirmation is required.",kind="REGISTRATION_REFERENCE",data={"draft":deepcopy(value)})

    def _registration(self,session,run,trace,mode):
        if mode=="STATUS" or re.search(r"\b(status|review|show|read)\b",run.registration_message or run.message,re.I):
            with session.lock:
                self._working(session,run)
                draft_id=session.active_draft_id
                if draft_id is None:reject("DRAFT_REQUIRED","No active registration draft is available.",404)
            value=draft_record(self._read(session,run,trace,"get_draft",draft_id))
            with session.lock:
                self._working(session,run)
                if session.active_draft_id!=draft_id:reject("STALE_DRAFT","The active registration draft changed.")
                ChatService._apply_result(session,"REGISTRATION_DRAFT",value)
                self._draft_card(session,run,value)
            return
        if not self.registration:reject("REGISTRATION_UNAVAILABLE","Registration assistance is unavailable.",503)
        run.mode="AI_ASSISTED"
        def guard():self._working(session,run)
        def budget():
            remaining=run.deadline-monotonic()
            if remaining<=0:reject("READ_LIMIT","Registration assistance reached its deadline.",504)
            return remaining
        from .contextual_customers import RegistrationCapability,REGISTRATION_TOOLS
        from .contextual_investigations import ScopedModel
        capability=RegistrationCapability(self.registration.crm,ScopedModel(self,session,run,self.registration.model,REGISTRATION_TOOLS),self.registration.before_write)
        with session.lock:
            guard()
            snapshot=session.chat_context()
            run.registration_write_started=False
            run.registration_reason=None
        message=run.registration_message or run.message
        def checked():
            with session.lock:
                guard()
                if snapshot!=session.chat_context():reject("STALE_DRAFT","Registration context changed. Review the current draft before continuing.")
        def loading():
            with session.lock:
                checked()
                run.registration_reason="MODEL_LOADING"
                self._card(run,"AI model is loading","Your registration request is retained while the local AI model prepares.",data={"code":"MODEL_LOADING","nextStep":"Please wait. No draft save has started."})
        def dispatch():
            checked()
            run.registration_write_started=True
        try:
            model=self.registration.model
            if isinstance(model,OllamaClient) and model._managed:
                model.wait_until_ready(timeout=min(12,max(0,budget()-11)),guard=checked,on_loading=loading)
                with session.lock:
                    checked();run.cards=[];run.registration_reason=None
            capability.prepare(session,message,trace,mode=mode,guard=checked,budget=budget,
                               on_bind=lambda value:self._draft_card(session,run,value),on_dispatch=dispatch)
        except ModelUnavailable as error:
            if error.reason!="MODEL_LOADING" or run.registration_write_started:raise
            with session.lock:
                checked()
                run.registration_reason="MODEL_LOADING"
                run.state,run.offers="NEEDS_DETAILS",{}
                self._card(run,"AI model is still loading","Your registration request is retained. No draft save has started.",data={"code":"MODEL_LOADING","nextStep":"Retry AI preparation explicitly when ready, or use the registration form."})
                self._offer(run,"RETRY_REGISTRATION_PREPARATION","Retry AI registration preparation",payload={"mode":mode,"message":message,"snapshot":snapshot})
                self._offer(run,"OPEN_REGISTRATION","Open registration review")

    def update(self,session,run_id,body,trace,*,action=False):
        with session.lock:
            run=self._owned(session,run_id)
            replay=self._replay(run,body["clientRequestId"],body)
            if replay:return replay
            self._check(session,run,context=body["contextVersion"])
            if run.version!=body["expectedRunVersion"]:reject("STALE_RUN","This choice changed. Review the latest assistance.")
            if len(run.receipts)>=24 or run.turns>=8:reject("RUN_LIMIT","Start a new assistance request.",429)
            offered=run.offers.get(body.get("actionId")) if action else None
            if action and run.busy and body.get("actionId")==run.cancel_action_id:offered={"kind":"CANCEL_ASSISTANCE","choices":{}}
            if action and not offered:reject("INVALID_CHOICE","Choose a current offered action.",422)
            kind=offered["kind"] if offered else None
            if kind=="OPEN_REGISTRATION":
                reject("UI_ACTION_ONLY","Open the existing registration review in the UI; this action does not retry a draft operation.",422)
            if "needs" in body and kind!="CONFIRM_NEEDS":reject("INVALID_REQUEST","Needs belong only to the current explicit needs confirmation.",422)
            if kind=="CANCEL_ASSISTANCE":
                run.state,run.busy,run.offers="CANCELLED",False,{}
                self._card(run,"Assistance stopped","No CRM order was cancelled; pending transaction recovery is preserved.")
                run.version+=1
                view=self._view(session,run,trace);run.receipts[body["clientRequestId"]]=(self._fingerprint(body),view)
                return view
            if not self.enabled:reject("CAPABILITY_DISABLED","Contextual assistance is disabled; existing trusted recovery remains available.",503)
            if run.busy:reject("RUN_IN_PROGRESS","Wait for or stop current assistance.")
            if run.state in {"CANCELLED","EXPIRED"}:reject("RUN_CLOSED","Start a new assistance request.")
            chosen=None
            if offered and offered["choices"]:
                chosen=offered["choices"].get(body.get("choiceId"))
                if not chosen:reject("INVALID_CHOICE","Choose a current offered item.",422)
            if not self.slots.acquire(blocking=False):reject("ASSISTANT_BUSY","Assistance is busy.",429)
            # Reserve a worker slot before consuming action/version. No mutation on queue rejection.
            def continuation():
                if self._continuity_action(session,run,trace,kind,chosen,offered):return
                if kind=="RETRY_PRODUCT_PREPARATION":return self._retry_product(session,run,trace,offered["payload"])
                if kind=="RETRY_REGISTRATION_PREPARATION":
                    with session.lock:
                        self._working(session,run)
                        saved=offered["payload"]
                        if run.registration_write_started or saved["snapshot"]!=session.chat_context():
                            reject("STALE_DRAFT","Registration changed. Review its current state instead of retrying preparation.")
                        run.registration_message=saved["message"]
                    return self._registration(session,run,trace,saved["mode"])
                if kind=="READ_LATEST_INVOICE_FACTS":
                    run.domain="INVOICE";run.invoice_query={"reference":None,"period":None,"list":False}
                    return self._invoices(session,run,trace)
                if kind=="USE_SUPPORTED_COMPARISON":
                    run.billing_override=True
                    return self._billing_issue(session,run,trace,offered["payload"])
                if kind=="RUN_BILLING":return self._billing_issue(session,run,trace,chosen["request"])
                if kind=="RUN_BILLING_AI":return self._billing_issue(session,run,trace,offered["payload"])
                if kind=="MORE_ORDERS":return self._orders(session,run,trace,offered["payload"])
                if kind=="READ_ORDER":return self._order_detail(session,run,trace,chosen["order"])
                if kind=="DIAGNOSE_ORDER":return self._order_detail(session,run,trace,offered["payload"],chosen["mode"])
                if kind in {"MORE_INVOICES","READ_INVOICE"}:return self._invoice_action(session,run,trace,kind,chosen,offered)
                if kind=="MORE_CATALOG":return self._catalog(session,run,trace,offered["payload"])
                if kind=="RESOLVE_ADVISORY":
                    with session.lock:
                        self._working(session,run)
                        current=session.advisory
                        if not current or (current.id,current.version)!=offered["payload"]:reject("STALE_ADVISORY","The existing advisory changed. Start again.")
                        run.advisory_ack=True
                        if chosen["mode"]=="RESUME":run.advisory_binding=(current.id,current.version)
                    return self._product(session,run,trace,resume=chosen["mode"]=="RESUME")
                if kind=="CONFIRM_NEEDS":return self._confirm_product(session,run,trace,body.get("needs"),offered["payload"])
                if kind=="RESOLVE_DRAFT":
                    with session.lock:
                        self._working(session,run)
                        if run.draft_binding!=(str(session.active_draft_id),session.active_draft_version):reject("STALE_DRAFT","The draft changed. Review it again.")
                        run.draft_ack=True
                    if chosen["mode"]=="KEEP":return self._resolve(session,run,trace)
                    run.domain="REGISTRATION"
                    if chosen["mode"]=="NEW":
                        value=draft_record(self._read(session,run,trace,"get_draft",session.active_draft_id))
                        if value["state"]=="COMMITTED":reject("VERIFY_CONFIRMATION","Verify the original registration transaction before replacing a committed draft.")
                        if (value["draftId"],value["version"])!=run.draft_binding:reject("STALE_DRAFT","The previous draft changed. Review its current version before replacing it.")
                    return self._registration(session,run,trace,chosen["mode"])
                if kind=="MORE_CUSTOMER_ACCOUNTS":return self._customer_facts(session,run,trace,offered["payload"])
                if kind=="MORE_SUBSCRIPTIONS":return self._subscriptions(session,run,trace,offered["payload"])
                if kind=="READ_SUBSCRIPTION":
                    item=chosen["subscription"]
                    value=subscription_record(self._read(session,run,trace,"get_subscription",session.selected_customer_id,session.selected_account_id,UUID(item["id"])),session.selected_customer_id,session.selected_account_id)
                    if value["version"]!=item["version"]:reject("STALE_SUBSCRIPTION","Subscription changed; reload its list.")
                    with session.lock:
                        self._working(session,run);run.state,run.offers="COMPLETED",{}
                        self._card(run,"Subscription "+value["productRef"],"Agreed inventory products and price snapshots from Core CRM.",kind="SUBSCRIPTION_DETAIL",data={"subscription":value})
                    return
                if kind=="SELECT_CUSTOMER":
                    customer=self._read(session,run,trace,"get_customer",UUID(chosen["customer"]["id"]))
                    checked=self._customer(customer)
                    if checked!=chosen["customer"] or (run.domain not in {"CUSTOMER","CUSTOMER_SEARCH"} and customer.get("status")!="ACTIVE"):raise CrmInvalidResponse
                    with session.lock:
                        self._working(session,run);self.before_selection(session,trace)
                        session.set_customer_selection(UUID(checked["id"]),customer);run.context=session.selection_epoch
                        session.customer_candidates.add(UUID(checked["id"]))
                        run.requested["customerRef"],run.requested["name"]=None,None
                        run.criteria=None;run.awaiting=None
                        if run.domain=="CUSTOMER_SEARCH":run.domain="CUSTOMER"
                    return self._resolve(session,run,trace)
                if kind=="SELECT_ACCOUNT":
                    wanted=chosen["account"];cursor=None
                    for _ in range(6):
                        payload=self._read(session,run,trace,"list_accounts",session.selected_customer_id,cursor=cursor)
                        items,cursor=self._accounts(payload)
                        verified=next((x for x in items if x==wanted),None)
                        if verified:break
                        if not cursor:break
                    if not verified:reject("SCOPE_UNAVAILABLE","The offered account changed. Refresh its choices.")
                    with session.lock:
                        self._working(session,run);self.before_selection(session,trace)
                        session.selected_account_id=UUID(wanted["id"]);session.selected_account_summary=deepcopy(wanted)
                        session.active_quote=session.advisory=session.active_order=session.order_investigation=None
                        session.selection_epoch+=1;run.context=session.selection_epoch
                    return self._dispatch_domain(session,run,trace)
                if kind=="CHOOSE_CAPABILITY":run.domain=chosen["domain"]
                elif kind=="RESOLVE_CONFLICT":
                    if chosen["keep"]:
                        run.requested["customerRef"],run.requested["name"]=None,None
                    else:
                        # Search does not clear existing workspace scope before explicit selection.
                        return self._find_customer(session,run,trace)
                elif kind=="MORE_ACCOUNTS":return self._find_accounts(session,run,trace,offered["payload"])
                elif not action:
                    text=body["message"]
                    if self._continue_message(session,run,text,trace):return
                    if WRITE.search(text):
                        run.domain="UNSUPPORTED"
                    elif BARE.fullmatch(text.strip()):
                        run.domain=None
                    elif run.domain=="REGISTRATION" and session.active_draft_id:
                        run.registration_message=text
                        return self._registration(session,run,trace,"CONTINUE")
                    elif run.domain=="PRODUCT" and run.advisory_binding and not run.awaiting:
                        return self._correct_product(session,run,trace,text)
                    elif run.awaiting=="CUSTOMER":
                        scope=named_scope(text)
                        if scope.get("ambiguous"):
                            run.criteria=None
                            run.state,run.offers="NEEDS_SCOPE",{}
                            self._card(run,"Choose one customer context","Enter one customer name or CRM reference to continue.")
                            return
                        run.criteria=({"customerRef":scope["customerRef"]} if scope.get("customerRef") else
                                      {"name":scope["name"]} if scope.get("name") else None)
                        if not run.criteria:
                            run.state,run.offers="NEEDS_SCOPE",{}
                            self._card(run,"Which customer?","Enter a customer name or CRM reference below. Your original request is retained.")
                            return
                        run.requested.pop("ambiguous",None)
                        return self._find_customer(session,run,trace)
                    else:
                        # A topic/needs change becomes explicit new input, never a hidden write.
                        run.active_message=text;run.domain=classify(text);run.requested=named_scope(text)
                return self._resolve(session,run,trace)
            run.state_before=run.state;run.turns+=1;run.reads=0;run.side_read=False;run.turn_model_start=run.model_calls;run.turn_started=monotonic();run.deadline=run.turn_started+30
            run.expires=monotonic()+900
            run.expires_at=(datetime.now(timezone.utc)+timedelta(minutes=15)).isoformat()
            run.state,run.busy,run.offers="RUNNING",True,{};run.version+=1
            run.correlation_id=trace
            self._offer(run,"CANCEL_ASSISTANCE","Stop assistance")
            view=self._view(session,run,trace);run.receipts[body["clientRequestId"]]=(self._fingerprint(body),view)
            try:self.pool.submit(self._work,session,run,trace,continuation)
            except Exception:
                self.slots.release();run.busy=False;run.state="FAILED"
                raise
            return view
