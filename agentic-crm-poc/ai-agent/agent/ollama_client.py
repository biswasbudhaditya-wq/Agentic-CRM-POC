import json
import logging
from threading import Event, Lock, Thread
from time import monotonic
from urllib.request import Request

from .http_json import UpstreamInvalidResponse, UpstreamTransportError, local_opener, read_json

CHAT_OPTIONS = {"temperature": 0, "num_ctx": 8192}
CHAT_STREAM = False
CHAT_THINK = False

class ModelUnavailable(Exception):
    def __init__(self, reason="MODEL_UNAVAILABLE"):
        self.reason = reason
        super().__init__(reason)


class ModelInvalidResponse(Exception):
    pass


class OllamaClient:
    def __init__(self, base_url: str, model: str, *, manage_readiness=False):
        self._base = base_url
        self._url = base_url + "/api/chat"
        self._model = model
        self._opener = local_opener()
        self._managed = manage_readiness
        self._prepare_lock = Lock()
        self._preparing = False
        self._last_prepare = float('-inf')

    def loaded(self, *, timeout=1):
        status, payload = read_json(self._opener, Request(self._base + "/api/ps"), timeout=timeout)
        if status != 200 or not isinstance(payload.get("models"), list):
            raise ModelUnavailable("MODEL_READINESS_UNAVAILABLE")
        return any(m.get("name") == self._model and m.get("context_length") == CHAT_OPTIONS["num_ctx"]
                   for m in payload["models"] if isinstance(m, dict))

    def prepare(self, *, timeout=30):
        # Empty prompt loads the already-configured model/context only. Never pull,
        # change model/options, infer user data or execute a business capability.
        request = Request(self._base + "/api/generate", data=json.dumps({"model": self._model,
            "prompt": "", "stream": False, "options": CHAT_OPTIONS}).encode(), method="POST",
            headers={"Content-Type": "application/json", "Accept": "application/json"})
        status, payload = read_json(self._opener, request, timeout=timeout)
        if status != 200 or payload.get("done") is not True or not self.loaded():
            raise ModelUnavailable("MODEL_READINESS_UNAVAILABLE")
        return True

    def begin_prepare(self):
        with self._prepare_lock:
            if self._preparing or monotonic() - self._last_prepare < 10: return
            self._preparing = True
            self._last_prepare = monotonic()
        def work():
            started = monotonic(); outcome = "READY"
            try: self.prepare()
            except Exception: outcome = "UNAVAILABLE"
            finally:
                with self._prepare_lock: self._preparing = False
                logging.getLogger("uvicorn.error.crm_model").info(json.dumps({"operation":"model.readiness",
                    "outcome":outcome,"durationMs":round((monotonic()-started)*1000,2)}))
        Thread(target=work, name="crm-model-readiness", daemon=True).start()

    def wait_until_ready(self, *, timeout, guard, on_loading):
        """Bounded preparation only; never replay inference or dispatch a CRM tool."""
        deadline = monotonic() + timeout
        waiting = False
        pause = Event()
        while True:
            guard()
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise ModelUnavailable("MODEL_LOADING")
            try:
                ready = self.loaded(timeout=min(1, remaining))
            except (UpstreamTransportError, UpstreamInvalidResponse):
                raise ModelUnavailable("MODEL_READINESS_UNAVAILABLE") from None
            guard()
            if monotonic() >= deadline:
                raise ModelUnavailable("MODEL_LOADING")
            if ready:
                return
            if not waiting:
                on_loading()
                self.begin_prepare()
                waiting = True
            pause.wait(min(.1, max(0, deadline - monotonic())))

    def chat(self, messages, tools, *, timeout=45):
        started = monotonic()
        if self._managed:
            try: ready = self.loaded()
            except (UpstreamTransportError, UpstreamInvalidResponse):
                raise ModelUnavailable("MODEL_READINESS_UNAVAILABLE") from None
            if not ready:
                self.begin_prepare()
                raise ModelUnavailable("MODEL_LOADING")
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
            status, response = read_json(self._opener, request, timeout=max(.01, timeout - (monotonic() - started)) if self._managed else timeout)
        except UpstreamTransportError as error:
            cause = error.__cause__
            reason = "MODEL_TIMEOUT" if isinstance(cause, TimeoutError) or isinstance(getattr(cause,"reason",None), TimeoutError) else "MODEL_UNAVAILABLE"
            raise ModelUnavailable(reason) from error
        except UpstreamInvalidResponse as error:
            raise ModelInvalidResponse from error
        message = response.get("message")
        if status >= 400:
            raise ModelUnavailable
        if status != 200 or not isinstance(message, dict) or message.get("role") != "assistant":
            raise ModelInvalidResponse
        metrics = {"operation":"model.inference","outcome":"RESPONSE"}
        for source,target in [("load_duration","loadMs"),("prompt_eval_duration","promptMs"),("eval_duration","generationMs")]:
            value = response.get(source)
            if type(value) is int and value >= 0: metrics[target] = round(value / 1_000_000, 2)
        logging.getLogger("uvicorn.error.crm_model").info(json.dumps(metrics))
        return message
