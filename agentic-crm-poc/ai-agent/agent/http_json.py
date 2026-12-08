import json
from http.client import HTTPException
from socket import gaierror
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener


class UpstreamTransportError(Exception):
    def __init__(self, may_have_received_request: bool):
        self.may_have_received_request = may_have_received_request


class UpstreamInvalidResponse(Exception):
    pass


class _NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def local_opener():
    return build_opener(ProxyHandler({}), _NoRedirects())


def read_json(opener, request, timeout, *, expected_headers=None):
    try:
        try:
            response = opener.open(request, timeout=timeout)
        except HTTPError as error:
            response = error
    except (URLError, OSError, HTTPException) as error:
        reason = error.reason if isinstance(error, URLError) else error
        raise UpstreamTransportError(
            not isinstance(reason, (ConnectionRefusedError, gaierror))
        ) from error
    try:
        with response:
            status = response.status
            if expected_headers and any(response.headers.get(name) != value for name, value in expected_headers.items()):
                raise UpstreamInvalidResponse
            raw = response.read(1_048_577)
    except (OSError, HTTPException) as error:
        raise UpstreamTransportError(True) from error
    if len(raw) > 1_048_576:
        raise UpstreamInvalidResponse
    try:
        payload = json.loads(raw, parse_constant=_reject_json_constant)
    except ValueError as error:
        raise UpstreamInvalidResponse from error
    if not isinstance(payload, dict):
        raise UpstreamInvalidResponse
    return status, payload


def _reject_json_constant(value):
    raise ValueError("Non-finite numeric value in JSON.")
