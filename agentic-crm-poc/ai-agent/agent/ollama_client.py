import json
from urllib.request import Request

from .http_json import UpstreamInvalidResponse, UpstreamTransportError, local_opener, read_json

CHAT_OPTIONS = {"temperature": 0, "num_ctx": 8192}
CHAT_STREAM = False
CHAT_THINK = False

class ModelUnavailable(Exception):
    pass


class ModelInvalidResponse(Exception):
    pass


class OllamaClient:
    def __init__(self, base_url: str, model: str):
        self._url = base_url + "/api/chat"
        self._model = model
        self._opener = local_opener()

    def chat(self, messages, tools, *, timeout=45):
        payload = {
            "model": self._model,
            "messages": messages,
            "tools": tools,
            "stream": CHAT_STREAM,
            "think": CHAT_THINK,
            "options": CHAT_OPTIONS,
        }
        request = Request(self._url, data=json.dumps(payload).encode(), method="POST",
                          headers={"Content-Type": "application/json", "Accept": "application/json"})
        try:
            status, response = read_json(self._opener, request, timeout=timeout)
        except UpstreamTransportError as error:
            raise ModelUnavailable from error
        except UpstreamInvalidResponse as error:
            raise ModelInvalidResponse from error
        message = response.get("message")
        if status >= 400:
            raise ModelUnavailable
        if status != 200 or not isinstance(message, dict) or message.get("role") != "assistant":
            raise ModelInvalidResponse
        return message
