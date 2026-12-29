import json
from typing import Any
from urllib.parse import urlencode
from urllib.request import Request
from uuid import UUID

from .http_json import UpstreamInvalidResponse, UpstreamTransportError, local_opener, read_json


class CrmUnavailable(Exception):
    def __init__(self, may_have_received_request: bool = False):
        self.may_have_received_request = may_have_received_request


class CrmInvalidResponse(Exception):
    pass


class ConfirmationOutcomeUnknown(Exception):
    def __init__(self, transaction_id: UUID):
        self.transaction_id = transaction_id


class AccountOutcomeUnknown(Exception):
    def __init__(self, transaction_id: UUID):
        self.transaction_id = transaction_id


class _CrmTransport:
    def __init__(self, base_url: str, token: str):
        self._base_url = base_url
        self._token = token
        self._opener = local_opener()

    def _request(self, method, path, session, trace, body=None, *,
                 success_status=200, idempotency_key=None, timeout=5) -> tuple[int, dict[str, Any]]:
        if not self._token:
            raise CrmUnavailable
        headers = {
            "Accept": "application/json",
            "Authorization": f"Bearer {self._token}",
            "X-CSR-Session": session,
            "X-Correlation-Id": trace,
        }
        if body is not None:
            headers["Content-Type"] = "application/json"
        if idempotency_key is not None:
            headers["Idempotency-Key"] = str(idempotency_key)
        request = Request(self._base_url + path, method=method, headers=headers,
                          data=None if body is None else json.dumps(body).encode())
        try:
            status, payload = read_json(self._opener, request, timeout=timeout)
            if status != success_status and not 400 <= status <= 599:
                raise CrmInvalidResponse
            if status >= 400:
                if not all(isinstance(payload.get(field), str) for field in ("code", "message")):
                    raise CrmInvalidResponse
                error_body = {"code": payload["code"], "message": payload["message"], "correlationId": trace}
                if isinstance(payload.get("fieldErrors"), list):
                    error_body["fieldErrors"] = payload["fieldErrors"]
                return status, error_body
            return status, payload
        except UpstreamInvalidResponse as error:
            raise CrmInvalidResponse from error
        except UpstreamTransportError as error:
            raise CrmUnavailable(error.may_have_received_request) from error


def _record(result, field, resource_id, required):
    status, payload = result
    if status == 200 and (payload.get(field) != str(resource_id) or not required <= payload.keys()):
        raise CrmInvalidResponse
    return result


def _creation_result(payload, transaction_id):
    if (payload.get("status") != "SUCCEEDED" or payload.get("transactionId") != str(transaction_id)
            or type(payload.get("draftVersion")) is not int or payload["draftVersion"] <= 0):
        return False
    try:
        for field in ("draftId", "customerId", "billingAccountId"):
            if str(UUID(payload[field])) != payload[field]:
                return False
    except (AttributeError, KeyError, TypeError, ValueError):
        return False
    return all(isinstance(payload.get(field), str) and payload[field]
               for field in ("customerRef", "billingAccountRef", "completedAt"))


class CrmClient(_CrmTransport):
    def list_resources(self, filters, session, trace):
        return self._request("GET", "/resources?" + urlencode(filters), session, trace)

    def match_products(self, customer_id, account_id, revision, needs, session, trace, *, timeout=5):
        return self._request("POST", "/catalog/match", session, trace, {
            "customerId": str(customer_id), "accountId": str(account_id),
            "catalogRevision": revision, "needs": needs,
        }, timeout=timeout)

    def preview_quote(self, customer_id, account_id, revision, configuration, session, trace):
        return self._request("POST", "/catalog/quote-preview", session, trace, {
            "customerId": str(customer_id), "accountId": str(account_id),
            "catalogRevision": revision, "configuration": configuration,
        })

    def get_quote(self, quote_id, session, trace):
        return self._request("GET", f"/quotes/{quote_id}", session, trace)

    def list_orders(self, customer_id, account_id, session, trace, *, limit=20, cursor=None, timeout=5):
        query = {"limit": limit}
        if cursor is not None:
            query["cursor"] = cursor
        return self._request("GET", f"/customers/{customer_id}/accounts/{account_id}/orders?"
                             + urlencode(query), session, trace, timeout=timeout)

    def get_order(self, customer_id, order_id, session, trace, *, timeout=5):
        return self._request("GET", f"/customers/{customer_id}/orders/{order_id}", session, trace, timeout=timeout)

    def get_order_diagnostic(self, customer_id, account_id, order_id, revision, session, trace, *, timeout=5):
        return self._request("GET", f"/customers/{customer_id}/accounts/{account_id}/orders/{order_id}"
                             f"/diagnostic-snapshot?" + urlencode({"revision": revision}), session, trace, timeout=timeout)

    def get_order_transaction(self, transaction_id, session, trace):
        return self._request("GET", f"/order-transactions/{transaction_id}", session, trace)

    def catalog_offerings(self, filters, session, trace, *, timeout=5):
        query = urlencode(filters)
        return self._request("GET", "/catalog/offerings" + ("?" + query if query else ""), session, trace,
                             timeout=timeout)

    def catalog_offering(self, offering_id: UUID, revision, session, trace):
        query = "?" + urlencode({"catalogRevision": revision}) if revision else ""
        return self._request("GET", f"/catalog/offerings/{offering_id}{query}", session, trace)

    def catalog_addons(self, offering_id: UUID, revision, session, trace):
        query = "?" + urlencode({"catalogRevision": revision}) if revision else ""
        return self._request("GET", f"/catalog/offerings/{offering_id}/addons{query}", session, trace)

    def get_draft(self, draft_id: UUID, session: str, trace: str, *, timeout=5) -> tuple[int, dict[str, Any]]:
        return _record(self._request("GET", f"/drafts/{draft_id}", session, trace, timeout=timeout), "draftId", draft_id,
                       {"version", "state", "attributes", "validation", "expiresAt"})

    def get_transaction(self, transaction_id: UUID, session: str, trace: str) -> tuple[int, dict[str, Any]]:
        status, payload = self._request("GET", f"/transactions/{transaction_id}", session, trace)
        if status == 200 and not _creation_result(payload, transaction_id):
            raise CrmInvalidResponse
        return status, payload

    def search(self, criteria, session, trace, *, timeout=5):
        return self._request("GET", "/customers?" + urlencode(criteria), session, trace, timeout=timeout)

    def get_customer(self, customer_id, session, trace, *, timeout=5):
        return _record(self._request("GET", f"/customers/{customer_id}", session, trace, timeout=timeout), "id", customer_id,
                       {"customerRef", "fullName", "mobileMasked", "status", "email", "address", "defaultBillingAccount"})

    def list_accounts(self, customer_id, session, trace, *, limit=20, cursor=None, timeout=5):
        query = {"limit": limit}
        if cursor is not None:
            query["cursor"] = cursor
        return self._request("GET", f"/customers/{customer_id}/accounts?" + urlencode(query), session, trace, timeout=timeout)

    def list_subscriptions(self, customer_id, account_id, session, trace, *, limit=20, cursor=None, timeout=5):
        query = {"limit": limit}
        if cursor is not None:
            query["cursor"] = cursor
        return self._request("GET", f"/customers/{customer_id}/accounts/{account_id}/subscriptions?"
                             + urlencode(query), session, trace, timeout=timeout)

    def get_subscription(self, customer_id, account_id, subscription_id, session, trace, *, timeout=5):
        return self._request("GET", f"/customers/{customer_id}/accounts/{account_id}"
                             f"/subscriptions/{subscription_id}", session, trace, timeout=timeout)

    def prepare_draft(self, attributes, session, trace, *, timeout=5):
        return self._request("POST", "/customers/validate", session, trace, {"attributes": attributes},timeout=timeout)

    def update_draft(self, draft_id, version, attributes, session, trace, *, timeout=5):
        return self._request("PATCH", f"/drafts/{draft_id}", session, trace,
                             {"version": version, "attributes": attributes},timeout=timeout)


class TrustedCrmClient(_CrmTransport):
    def discard_draft(self, draft_id, version, session, trace):
        return _record(self._request("POST", f"/drafts/{draft_id}/discard", session, trace, {"version": version}),
                       "draftId", draft_id, {"version", "state", "attributes", "validation", "expiresAt"})

    def authorize_order_review(self, quote_id, needs_version, advisory, session, trace):
        body = {"needsVersion": needs_version}
        if advisory is not None:
            body.update({"advisoryRunId": advisory[0], "advisoryVersion": advisory[1]})
        return self._request("POST", f"/quotes/{quote_id}/order-review", session, trace, body)

    def revoke_order_review(self, quote_id, session, trace):
        return self._request("POST", f"/quotes/{quote_id}/order-review/revoke", session, trace,
                             {}, timeout=5)

    def confirm_order(self, quote_id, quote_version, transaction_id, key, session, trace):
        return self._request("POST", "/product-orders/confirm", session, trace,
                             {"quoteId": str(quote_id), "quoteVersion": quote_version,
                              "transactionId": str(transaction_id)},
                             success_status=201, idempotency_key=key, timeout=8)

    def create_quote(self, customer_id, account_id, revision, configuration, needs_version, session, trace):
        body = {"customerId": str(customer_id), "accountId": str(account_id),
                "catalogRevision": revision, "configuration": configuration}
        if needs_version is not None:
            body["needsVersion"] = needs_version
        return self._request("POST", "/quotes", session, trace, body, success_status=201)

    def create_account(self, customer_id, account_type, transaction_id, key, session, trace):
        if not self._token:
            raise CrmUnavailable
        try:
            status, payload = self._request("POST", f"/customers/{customer_id}/accounts", session, trace, {
                "type": account_type, "transactionId": str(transaction_id),
            }, success_status=201, idempotency_key=key)
        except CrmUnavailable as error:
            if not error.may_have_received_request:
                raise
            raise AccountOutcomeUnknown(transaction_id) from error
        except CrmInvalidResponse as error:
            raise AccountOutcomeUnknown(transaction_id) from error
        if status >= 500:
            raise AccountOutcomeUnknown(transaction_id)
        if status == 201:
            try:
                valid = (str(UUID(payload["id"])) == payload["id"]
                         and isinstance(payload["accountRef"], str) and bool(payload["accountRef"])
                         and payload["type"] == account_type and payload["status"] == "ACTIVE"
                         and payload["isDefault"] is False and type(payload["version"]) is int
                         and payload["version"] >= 1)
            except (KeyError, TypeError, ValueError):
                valid = False
            if not valid:
                raise AccountOutcomeUnknown(transaction_id)
        return status, payload

    def review_duplicates(self, draft_id, version, candidate_ids, session, trace):
        return self._request("POST", f"/drafts/{draft_id}/duplicate-review", session, trace, {
            "version": version,
            "decision": "DISTINCT_CUSTOMER",
            "candidateIds": [str(candidate) for candidate in candidate_ids],
        })

    def confirm(self, draft_id, version, transaction_id, key, session, trace):
        if not self._token:
            raise CrmUnavailable
        try:
            status, payload = self._request("POST", "/customers", session, trace, {
                "draftId": str(draft_id), "version": version, "transactionId": str(transaction_id),
            }, success_status=201, idempotency_key=key)
        except CrmUnavailable as error:
            if not error.may_have_received_request:
                raise
            raise ConfirmationOutcomeUnknown(transaction_id) from error
        except CrmInvalidResponse as error:
            raise ConfirmationOutcomeUnknown(transaction_id) from error
        if status >= 500:
            raise ConfirmationOutcomeUnknown(transaction_id)
        if status == 201 and (not _creation_result(payload, transaction_id)
                              or payload.get("draftId") != str(draft_id) or payload.get("draftVersion") != version):
            raise ConfirmationOutcomeUnknown(transaction_id)
        return status, payload
