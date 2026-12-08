"""Evaluation-only ASGI entry points for the P2-M6 panels."""

import json
import re

from agent.billing_evidence import DISCOUNT, USAGE, tool_schemas
from agent.main import create_app
from agent.config import Settings
from agent.ollama_client import ModelInvalidResponse, OllamaClient
from .poc2_model import PAIR_OBJECTIVE

PRIORITY_TOOLS = {USAGE: ["roaming"], DISCOUNT: ["discount"]}
PRIORITY_CATEGORIES = {"ROAMING_USAGE": "roaming", "DISCOUNT": "discount"}


def first_eligible_lookup(offers):
    # Offers are inserted in comparison order. The ledger adds order reads after valid subscription evidence.
    tool, references = next(iter(offers.items()))
    return tool, references[0]


class FixtureWorkspaceSearch:
    def chat(self, messages, tools, *, timeout=45):
        # Only the standard workspace preselection for synthetic fixtures is supported here.
        match = re.fullmatch(r"Search for the existing customer with reference (CRM-\d{6})\.", messages[-1]["content"])
        if match is None or not any(tool["function"]["name"] == "search_customer" for tool in tools):
            raise ModelInvalidResponse
        return {"role": "assistant", "tool_calls": [{"function": {
            "name": "search_customer", "arguments": {"customerRef": match[1]},
        }}]}


class LiveEvaluationModel:
    def __init__(self, ollama):
        self._workspace = FixtureWorkspaceSearch()
        self._ollama = ollama

    def chat(self, messages, tools, *, timeout=45):
        if any(tool["function"]["name"] == "search_customer" for tool in tools):
            return self._workspace.chat(messages, tools, timeout=timeout)
        return self._ollama.chat(messages, tools, timeout=timeout)


class PriorityEvaluationModel(LiveEvaluationModel):
    def chat(self, messages, tools, *, timeout=45):
        if any(tool["function"]["name"] == "search_customer" for tool in tools):
            return super().chat(messages, tools, timeout=timeout)

        # Only evaluation aliases reach Gemma. The normal handler checks the translated references again.
        data = json.loads(messages[-1]["content"])
        changes = {PRIORITY_CATEGORIES.get(change["category"]): change for change in data["changes"]}
        if len(data["changes"]) != 2 or set(changes) != set(PRIORITY_CATEGORIES.values()):
            raise ModelInvalidResponse
        aliases = {change["changeRef"]: name for name, change in changes.items()}
        offered = {tool["function"]["name"]: tool["function"]["parameters"]["properties"]["changeRef"]["enum"] for tool in tools}
        visible = {tool: references for tool, references in PRIORITY_TOOLS.items() if tool in offered}
        if len(visible) != len(offered) or any([aliases.get(ref) for ref in offered[tool]] != refs for tool, refs in visible.items()):
            raise ModelInvalidResponse
        ordered_changes = [{**changes[alias], "changeRef": alias} for alias in PRIORITY_CATEGORIES.values()]
        lookups = [{**lookup, "changeRef": aliases[lookup["changeRef"]]} for lookup in data["lookups"]]
        comparison = {field: data[field] for field in ("currency", "previousTotal", "currentTotal", "delta")}
        comparison["changes"] = ordered_changes
        evaluation = {"objective": PAIR_OBJECTIVE, "comparison": comparison, "lookups": lookups}
        reply = self._ollama.chat([messages[0], {"role": "user", "content": json.dumps(evaluation)}],
                                  tool_schemas(visible), timeout=timeout)
        calls = reply.get("tool_calls")
        if isinstance(calls, list) and len(calls) == 1 and isinstance(calls[0], dict):
            function = calls[0].get("function")
            if isinstance(function, dict) and isinstance(function.get("arguments"), dict):
                name, args = function.get("name"), function["arguments"]
                alias = args.get("changeRef")
                if not isinstance(name, str) or alias not in visible.get(name, ()):
                    raise ModelInvalidResponse
                function["arguments"] = {**args, "changeRef": changes[alias]["changeRef"]}
        return reply


def create_deterministic_app():
    return create_app(model=FixtureWorkspaceSearch(), choose_billing_follow_up=first_eligible_lookup)


def create_live_panel_app():
    settings = Settings.from_environment()
    ollama = OllamaClient(settings.ollama_base_url, settings.ollama_model)
    return create_app(model=LiveEvaluationModel(ollama))


def create_priority_panel_app():
    settings = Settings.from_environment()
    ollama = OllamaClient(settings.ollama_base_url, settings.ollama_model)
    return create_app(model=PriorityEvaluationModel(ollama))
