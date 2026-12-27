"""Task 6 customer presentation and isolated existing registration capability."""
from copy import deepcopy
from time import monotonic
from uuid import UUID
import re

from .chat import SYSTEM_PROMPT, ChatService
from .crm_client import CrmInvalidResponse, CrmUnavailable
from .ollama_client import ModelInvalidResponse, ModelUnavailable
from .tools import OLLAMA_TOOLS, ATTRIBUTES, _valid, InvalidToolCall, parse_tool_call

REGISTRATION_TOOLS = {"prepare_customer_creation", "update_customer_draft", "get_draft_status"}

def draft_record(value):
    try:
        UUID(value["draftId"])
        if type(value["version"]) is not int or value["version"]<1 or value["state"] not in {"INCOMPLETE","READY","BLOCKED","COMMITTED","EXPIRED","CANCELLED"}:raise ValueError
        if not _valid(value["attributes"],ATTRIBUTES) or not isinstance(value["expiresAt"],str):raise ValueError
        validation=value["validation"]
        if not isinstance(validation["missingFields"],list) or len(validation["missingFields"])>30 or not all(isinstance(x,str) for x in validation["missingFields"]) or not isinstance(validation["fieldErrors"],list) or len(validation["fieldErrors"])>30 or not isinstance(validation["matches"],list) or len(validation["matches"])>20 or validation["duplicateStatus"] not in {"NONE","HARD_DUPLICATE","REVIEW_REQUIRED","RESOLVED"}:raise ValueError
        return value
    except (KeyError,TypeError,ValueError):raise CrmInvalidResponse from None

class RegistrationCapability:
    """Reuse PoC1 prompt/schema/binding; no search, confirmation or duplicate override."""
    def __init__(self,crm,model,before_write=lambda session,trace:None):self.crm,self.model,self.before_write=crm,model,before_write

    def prepare(self,session,message,trace,*,mode,guard,budget,on_bind,on_dispatch=lambda:None):
        with session.lock:
            guard()
            snapshot=session.chat_context()
            allowed={"prepare_customer_creation"} if mode=="NEW" else {"update_customer_draft","get_draft_status"}
            if mode!="NEW" and session.active_draft_id is None:raise InvalidToolCall("There is no current draft to edit.")
        import json
        tools=[t for t in OLLAMA_TOOLS if t["function"]["name"] in allowed]
        references={k:snapshot[k] for k in ["draftId","draftVersion"]}
        timeout=min(8,budget())
        response=self.model.chat([{"role":"system","content":SYSTEM_PROMPT+"\nRegistration only. Use only supplied draft references: "+json.dumps(references)},
                                  {"role":"user","content":message}],tools,timeout=timeout)
        call=parse_tool_call(response)
        if call is None or call[0] not in allowed:raise InvalidToolCall("No allowed registration proposal was returned.")
        name,args=call
        with session.lock:
            guard()
            if snapshot!=session.chat_context():raise InvalidToolCall("Registration context changed. Review the current draft.")
            timeout=min(3,budget())
            if name=="prepare_customer_creation":
                if session.active_draft_id:
                    prior_status,prior=self.crm.get_draft(session.active_draft_id,session.reference,trace,timeout=timeout)
                    if prior_status!=200 or prior.get("state")=="COMMITTED" or prior.get("version")!=snapshot["draftVersion"]:
                        raise InvalidToolCall("The previous draft changed; review it before starting another.")
                on_dispatch()
                self.before_write(session,trace)
                result=self.crm.prepare_draft(args["attributes"],session.reference,trace,timeout=min(3,budget()))
            else:
                if UUID(args["draftId"])!=session.active_draft_id:raise InvalidToolCall("The proposed draft does not belong to this task.")
                if name=="get_draft_status":result=self.crm.get_draft(session.active_draft_id,session.reference,trace,timeout=timeout)
                else:
                    if args["version"]!=session.active_draft_version:raise InvalidToolCall("The draft version changed.")
                    on_dispatch()
                    self.before_write(session,trace)
                    result=self.crm.update_draft(session.active_draft_id,args["version"],args["attributes"],session.reference,trace,timeout=timeout)
            status,value=result
            if status!=200:raise InvalidToolCall("Core CRM could not prepare the registration draft.")
            value=draft_record(value)
            guard()
            ChatService._apply_result(session,"REGISTRATION_DRAFT",value)
            on_bind(value)
            return deepcopy(value)

def subscription_record(value,customer,account):
    try:
        UUID(value["id"])
        if value["customerId"]!=str(customer) or value["accountId"]!=str(account):raise ValueError
        if not re.fullmatch(r"PRD-\d{6,}",value["productRef"]) or type(value["version"]) is not int or value["version"]<1:raise ValueError
        if not isinstance(value["products"],list) or not isinstance(value["status"],str) or not isinstance(value["agreedPrices"],list):raise ValueError
        return value
    except (KeyError,TypeError,ValueError):raise CrmInvalidResponse from None
