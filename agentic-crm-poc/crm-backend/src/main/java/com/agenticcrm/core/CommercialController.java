package com.agenticcrm.core;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import tools.jackson.databind.JsonNode;

@RestController
class CommercialController {
    private final CrmRequests requests;
    private final CommercialMatcher matcher;
    private final CommercialPricing pricing;
    private final CommercialQuotes quotes;

    CommercialController(CrmRequests requests, CommercialMatcher matcher,
            CommercialPricing pricing, CommercialQuotes quotes) {
        this.requests = requests;
        this.matcher = matcher;
        this.pricing = pricing;
        this.quotes = quotes;
    }

    @PostMapping("/api/catalog/match")
    ResponseEntity<?> match(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                ignored -> matcher.match(MatchInput.parse(body)));
    }

    @PostMapping("/api/catalog/quote-preview")
    ResponseEntity<?> preview(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                ignored -> pricing.preview(CatalogInput.parse(body)).price());
    }

    @PostMapping("/api/quotes")
    ResponseEntity<?> createQuote(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true,
                context -> ResponseEntity.status(HttpStatus.CREATED).body(quotes.create(body, context.session())));
    }

    @GetMapping("/api/quotes/{quoteId}")
    ResponseEntity<?> getQuote(@PathVariable String quoteId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                context -> quotes.get(CrmRequests.uuid(quoteId, "quoteId"), context.session()));
    }

    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    ResponseEntity<?> malformed(@RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return CrmRequests.error(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Supply valid JSON.",
                CorrelationIds.resolve(correlationId), java.util.List.of());
    }
}
