from uuid import UUID


class InvalidToolCall(Exception):
    pass


def _object(properties, required=(), minimum=0):
    return {"type": "object", "properties": properties, "required": list(required),
            "additionalProperties": False, "minProperties": minimum}


def _text(maximum, nullable=False, description=""):
    result = {"type": "string", "maxLength": maximum}
    if nullable:
        result["type"] = ["string", "null"]
    if description:
        result["description"] = description
    return result


ID = {"type": "string", "format": "uuid"}
ATTRIBUTES = _object({
    "fullName": _text(120, True, "Copy the full customer name whenever the CSR supplies it."),
    "mobile": _text(32, True),
    "identityRef": _text(40, True),
    "email": _text(254, True),
    "address": {**_object({
        "line1": _text(120, True), "line2": _text(120, True), "city": _text(80, True),
        "region": _text(80, True), "postalCode": _text(20, True), "countryCode": _text(2, True),
    }), "type": ["object", "null"]},
})

REGISTRY = {
    "search_customer": ("Find customers using the supplied name, mobile or customer reference.",
                        _object({"name": _text(120), "mobile": _text(32), "customerRef": _text(64)}, minimum=1)),
    "get_customer_details": ("Read details for the already selected customer.",
                             _object({"customerId": ID}, ("customerId",))),
    "prepare_customer_creation": (
        "Save a new registration draft without creating a customer. Copy all supplied fields, including the full name.",
        _object({"attributes": ATTRIBUTES}, ("attributes",))),
    "update_customer_draft": ("Edit the active draft using its current version. An address replaces the previous address.",
                              _object({"draftId": ID, "version": {"type": "integer", "minimum": 1, "maximum": 2147483647},
                                       "attributes": {**ATTRIBUTES, "minProperties": 1}},
                                      ("draftId", "version", "attributes"))),
    "get_draft_status": ("Read the current state of the active draft.", _object({"draftId": ID}, ("draftId",))),
    "check_creation_status": ("Read a known transaction for this session.", _object({"transactionId": ID}, ("transactionId",))),
}

def _model_schema(schema):
    result = dict(schema)
    if isinstance(schema["type"], list):
        result["type"] = next(kind for kind in schema["type"] if kind != "null")
        result["description"] = (schema.get("description", "") + " Use null only to explicitly clear this field.").strip()
    if "properties" in schema:
        result["properties"] = {name: _model_schema(value) for name, value in schema["properties"].items()}
    return result


OLLAMA_TOOLS = [
    {"type": "function", "function": {"name": name, "description": description, "parameters": _model_schema(schema)}}
    for name, (description, schema) in REGISTRY.items()
]


def canonical_uuid(value: str) -> UUID:
    parsed = UUID(value)
    if str(parsed) != value.lower():
        raise ValueError
    return parsed


def parse_tool_call(message):
    calls = message.get("tool_calls")
    if calls is None or calls == []:
        return None
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        raise InvalidToolCall("Use exactly one CRM tool per chat request.")
    function = calls[0].get("function")
    if not isinstance(function, dict) or not isinstance(function.get("name"), str):
        raise InvalidToolCall("The model returned an invalid CRM tool.")
    name = function["name"]
    if name not in REGISTRY:
        raise InvalidToolCall("The model requested an unsupported CRM tool.")
    arguments = function.get("arguments")
    if not _valid(arguments, REGISTRY[name][1]):
        raise InvalidToolCall("The model supplied invalid CRM tool arguments.")
    if name == "search_customer" and not all(value.strip() for value in arguments.values()):
        raise InvalidToolCall("Search criteria must be nonblank.")
    return name, arguments


def _valid(value, schema):
    kind = schema["type"]
    if isinstance(kind, list):
        if value is None:
            return "null" in kind
        kind = next(item for item in kind if item != "null")
    if kind == "object":
        return (
            isinstance(value, dict) and len(value) >= schema["minProperties"]
            and set(schema["required"]) <= value.keys() <= schema["properties"].keys()
            and all(_valid(item, schema["properties"][key]) for key, item in value.items())
        )
    if kind == "integer":
        return type(value) is int and schema["minimum"] <= value <= schema["maximum"]
    if not isinstance(value, str) or "\0" in value:
        return False
    if schema.get("format") == "uuid":
        try:
            canonical_uuid(value)
        except ValueError:
            return False
    return len(value) <= schema.get("maxLength", 36)
