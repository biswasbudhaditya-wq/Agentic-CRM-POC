package com.agenticcrm.core;

import java.util.UUID;

/** Immutable internal scope read under the coordinator's order row lock; never model/browser input. */
record FulfillmentOrder(UUID id,UUID quote,UUID customer,UUID account,String owner,String catalog,String status) {}
