from dataclasses import dataclass, field
from os import environ
from urllib.parse import urlsplit


@dataclass(frozen=True)
class Settings:
    core_crm_base_url: str
    ollama_base_url: str
    tool_token: str = field(repr=False)
    trusted_action_token: str = field(repr=False)
    ui_origin: str
    session_ttl_seconds: int
    ollama_model: str
    billing_read_token: str = field(default="", repr=False)
    contextual_assistance_enabled: bool = True

    @classmethod
    def from_environment(cls) -> "Settings":
        contextual_enabled=environ.get("CRM_CONTEXTUAL_ASSISTANCE_ENABLED","true").lower()
        if contextual_enabled not in {"true","false"}:raise ValueError("CRM_CONTEXTUAL_ASSISTANCE_ENABLED must be true or false.")
        ui_origin = _base_url("CRM_UI_ORIGIN", "http://127.0.0.1:3000")
        if urlsplit(ui_origin).path:
            raise ValueError("CRM_UI_ORIGIN must contain only a scheme, host, and optional port.")
        token = _service_token("CRM_TOOL_TOKEN")
        trusted = _service_token("CRM_TRUSTED_ACTION_TOKEN")
        billing = _service_token("CRM_BILLING_READ_TOKEN")
        configured = [value for value in (token, trusted, billing) if value]
        if len(set(configured)) != len(configured):
            raise ValueError("CRM service tokens must be different.")
        try:
            ttl = int(environ.get("CRM_SESSION_TTL_SECONDS", "3600"))
        except ValueError:
            raise ValueError("CRM_SESSION_TTL_SECONDS must be a positive integer.") from None
        if ttl <= 0:
            raise ValueError("CRM_SESSION_TTL_SECONDS must be a positive integer.")
        return cls(
            core_crm_base_url=_base_url("CORE_CRM_BASE_URL", "http://127.0.0.1:8080/api"),
            ollama_base_url=_base_url("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
            tool_token=token,
            trusted_action_token=trusted,
            ui_origin=ui_origin,
            session_ttl_seconds=ttl,
            ollama_model=environ.get("OLLAMA_MODEL", "gemma4:e4b").strip() or "gemma4:e4b",
            billing_read_token=billing,
            contextual_assistance_enabled=contextual_enabled=="true",
        )


def _service_token(name: str) -> str:
    value = environ.get(name, "")
    if any(not 33 <= ord(character) <= 126 for character in value):
        raise ValueError(f"{name} must contain only printable ASCII without spaces.")
    return value


def _base_url(name: str, default: str) -> str:
    value = environ.get(name, default).strip().rstrip("/")
    try:
        url = urlsplit(value)
        _ = url.port  # Reject malformed and out-of-range ports at startup.
        valid = (
            url.scheme in {"http", "https"}
            and url.hostname
            and url.username is None
            and not url.query
            and not url.fragment
            and not any(character.isspace() for character in value)
        )
    except ValueError:
        valid = False
    if not valid:
        raise ValueError(f"{name} must be an HTTP(S) base URL without credentials, query, or fragment.")
    return value
