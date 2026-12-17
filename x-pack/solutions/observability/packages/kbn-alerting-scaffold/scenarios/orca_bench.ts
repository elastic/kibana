/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleDefinition, Scenario } from '../lib/types';

/**
 * Alerting v2 ES|QL rules for an ORCA-bench replay of the OpenTelemetry demo.
 * `logs-*`, `metrics-*`, and `traces-*` match the `*-orcabench.otel-*` streams.
 */

const FIFTEEN_MINUTES = '15m';
const FIVE_MINUTES = '5m';
const ONE_MINUTE = '1m';

/** Above the demo's standing failure rate. */
const FAILURE_RATE_PERCENT = 5;

/** Trace latency is `duration`, in nanoseconds. */
const LATENCY_P95_NANOS = 500_000_000;

const BAD_EVENTS = 8;
const SERVICE_ERRORS_IN_FIVE_MINUTES = 30;
const ESTATE_ERRORS_IN_FIVE_MINUTES = 40;
const HOST_ERRORS_IN_FIVE_MINUTES = 30;

/**
 * Not a quiet-hour ceiling. Minutes outside the flood and kafka faults still
 * clear this, up to about 1100.
 */
const HOST_LOG_COUNT_PER_MINUTE = 900;

const CHECKOUT_CHARGE_FAILURES = 15;

/** Quiet cart updates stay under 200ms. The cart fault waits out a 15s deadline. */
const CART_UPDATE_SLOW_NANOS = 5_000_000_000;

const CONTAINER_CPU = 80;

/** User + system. Idle is about 0.08. */
const HOST_CPU = 0.5;

const KAFKA_LAG = 100;
const AD_GC_WARNINGS = 2;

/** `load-generator` logs `ERROR` through quiet hours. */
const ERROR_LOGS =
  'log.level IN ("Error", "error", "ERROR") AND (service.name IS NULL OR service.name != "load-generator")';

const SERVER_SPANS = 'kind == "Server"';

/** flagd EventStream is a long poll. */
const SERVER_SPANS_EXCEPT_FLAGD = `${SERVER_SPANS} AND service.name != "flagd"`;

/** `cpu0`–`cpu7`. The numeric ids (`1`–`8`) repeat the same gauge. */
const HOST_CPU_SERIES = 'attributes.cpu LIKE "cpu*" AND attributes.state IN ("user", "system")';

/**
 * `load-generator` stays above {@link CONTAINER_CPU} all day, and so do the platform sidecars.
 */
const SHOP_CONTAINERS = [
  'ad',
  'cart',
  'checkout',
  'currency',
  'email',
  'frontend',
  'frontend-proxy',
  'payment',
  'product-catalog',
  'product-reviews',
  'quote',
  'recommendation',
  'shipping',
  'accounting',
  'fraud-detection',
  'kafka',
]
  .map((name) => `"${name}"`)
  .join(', ');

const CART_UPDATES =
  '(span.name == "POST /oteldemo.CartService/AddItem" OR span.name == "POST /oteldemo.CartService/EmptyCart")';

/** `body.text` is text. The quoted phrase matches the whole phrase; `:` would match any of the words. */
const logPhrase = (text: string): string => `QSTR("""body.text:"${text}"""")`;

const rule = (
  key: string,
  name: string,
  lookback: string,
  base: string,
  breach: string,
  groupBy?: readonly string[]
): RuleDefinition => ({
  key,
  rule: {
    kind: 'alert',
    metadata: { name },
    schedule: { every: '1m', lookback },
    query: {
      base,
      breach: { segment: `WHERE ${breach}` },
    },
    ...(groupBy === undefined ? {} : { grouping: { fields: [...groupBy] } }),
    recovery: { strategy: 'no_breach' },
    no_data: { strategy: 'ignore' },
    time_field: '@timestamp',
  },
});

const countByService = (
  key: string,
  name: string,
  index: 'logs-*' | 'traces-*',
  where: string,
  lookback: string,
  threshold: number
): RuleDefinition =>
  rule(
    key,
    name,
    lookback,
    `FROM ${index} | WHERE ${where} | STATS matches = COUNT(*) BY service.name`,
    `matches > ${threshold}`,
    ['service.name']
  );

/** adFailure, productCatalogFailure, paymentFailure, paymentUnreachable, cartFailure */
const errorsByService = rule(
  'errors_by_service',
  'Service error rate',
  FIFTEEN_MINUTES,
  `FROM traces-* | WHERE ${SERVER_SPANS_EXCEPT_FLAGD} | STATS failures = COUNT(*) WHERE attributes.event.outcome == "failure", spans = COUNT(*) BY service.name | EVAL failure_rate = 100.0 * failures / spans`,
  `failure_rate > ${FAILURE_RATE_PERCENT}`,
  ['service.name']
);

/** adHighCpu, adManualGc, cartFailure */
const latencyByService = rule(
  'latency_by_service',
  'Service latency p95',
  FIFTEEN_MINUTES,
  `FROM traces-* | WHERE ${SERVER_SPANS_EXCEPT_FLAGD} | STATS latency_p95 = PERCENTILE(duration, 95) BY service.name`,
  `latency_p95 > ${LATENCY_P95_NANOS}`,
  ['service.name']
);

/** adFailure, adHighCpu, adManualGc, productCatalogFailure, paymentUnreachable, cartFailure */
const badEventsByService = rule(
  'bad_events_by_service',
  'Service bad events',
  FIFTEEN_MINUTES,
  `FROM traces-* | WHERE ${SERVER_SPANS_EXCEPT_FLAGD} AND (attributes.event.outcome == "failure" OR duration > ${LATENCY_P95_NANOS}) | STATS bad_events = COUNT(*) BY service.name`,
  `bad_events > ${BAD_EVENTS}`,
  ['service.name']
);

/** adFailure. Client and server spans share this name, so the group is `frontend` as well as `ad`. */
const adGetAdsFailures = countByService(
  'ad_getads_failures',
  'GetAds failures',
  'traces-*',
  'span.name == "oteldemo.AdService/GetAds" AND attributes.event.outcome == "failure"',
  FIFTEEN_MINUTES,
  0
);

/** kafkaQueueProblems */
const logErrorsByService = rule(
  'log_errors_by_service',
  'Error spike by service',
  FIVE_MINUTES,
  `FROM logs-* | WHERE ${ERROR_LOGS} | STATS error_count = COUNT(*) BY service.name`,
  `error_count > ${SERVICE_ERRORS_IN_FIVE_MINUTES}`,
  ['service.name']
);

/** kafkaQueueProblems */
const logErrorsGlobal = rule(
  'log_errors_global',
  'Error spike',
  FIVE_MINUTES,
  `FROM logs-* | WHERE ${ERROR_LOGS} | STATS error_count = COUNT(*)`,
  `error_count > ${ESTATE_ERRORS_IN_FIVE_MINUTES}`
);

/** kafkaQueueProblems */
const hostErrorCount = rule(
  'host_error_count',
  'Errors per host',
  FIVE_MINUTES,
  `FROM logs-* | WHERE ${ERROR_LOGS} | STATS error_count = COUNT(*) BY host.name`,
  `error_count > ${HOST_ERRORS_IN_FIVE_MINUTES}`,
  ['host.name']
);

/** kafkaQueueProblems */
const orderParseErrors = countByService(
  'order_parse_errors',
  'Order parsing failed',
  'logs-*',
  logPhrase('Order parsing failed'),
  FIVE_MINUTES,
  SERVICE_ERRORS_IN_FIVE_MINUTES
);

/** adManualGc */
const adGcWarnings = countByService(
  'ad_gc_warnings',
  'Manual GC logs',
  'logs-*',
  logPhrase('manual gc'),
  FIVE_MINUTES,
  AD_GC_WARNINGS
);

/** adHighCpu */
const containerCpu = rule(
  'container_cpu',
  'Container CPU above 80',
  ONE_MINUTE,
  `FROM metrics-* | WHERE attributes.container_name IN (${SHOP_CONTAINERS}) AND metrics.container_cpu_utilization_ratio IS NOT NULL | STATS cpu = AVG(metrics.container_cpu_utilization_ratio) BY attributes.container_name`,
  `cpu > ${CONTAINER_CPU}`,
  ['attributes.container_name']
);

/** adHighCpu */
const hostCpu = rule(
  'host_cpu',
  'Host CPU above 50%',
  ONE_MINUTE,
  `FROM metrics-* | WHERE ${HOST_CPU_SERIES} | STATS user_cpu = AVG(metrics.system_cpu_utilization_ratio) WHERE attributes.state == "user", system_cpu = AVG(metrics.system_cpu_utilization_ratio) WHERE attributes.state == "system" BY host.name | EVAL host_cpu = user_cpu + system_cpu`,
  `host_cpu > ${HOST_CPU}`,
  ['host.name']
);

/** kafkaQueueProblems */
const kafkaConsumerLag = rule(
  'kafka_consumer_lag',
  'Kafka consumer lag',
  FIVE_MINUTES,
  'FROM metrics-* | WHERE metrics.kafka_consumer_records_lag_max IS NOT NULL | STATS lag = MAX(metrics.kafka_consumer_records_lag_max) BY service.name',
  `lag > ${KAFKA_LAG}`,
  ['service.name']
);

/** kafkaQueueProblems, loadGeneratorFloodHomepage */
const hostLogVolume = rule(
  'host_log_volume',
  'High log volume per host',
  ONE_MINUTE,
  'FROM logs-* | STATS log_count = COUNT(*) BY host.name',
  `log_count > ${HOST_LOG_COUNT_PER_MINUTE}`,
  ['host.name']
);

/** productCatalogFailure */
const productGetFailures = countByService(
  'product_get_failures',
  'GetProduct failures',
  'traces-*',
  'service.name == "product-catalog" AND span.name == "oteldemo.ProductCatalogService/GetProduct" AND attributes.event.outcome == "failure"',
  FIFTEEN_MINUTES,
  0
);

/** productCatalogFailure. The matching span is the caller's, so the group is `frontend`. */
const catalogFault = countByService(
  'catalog_fault',
  'Catalog error message',
  'traces-*',
  // Keyword field. A quoted phrase does not match it.
  'attributes.grpc.error_message LIKE "*Product*Catalog*Fail*"',
  FIFTEEN_MINUTES,
  0
);

/** productCatalogFailure. The route span is the frontend's, so the group is `frontend`. */
const productPageErrors = countByService(
  'product_page_errors',
  'Product page failures',
  'traces-*',
  'span.name == "GET /api/products/{productId}" AND attributes.event.outcome == "failure"',
  FIFTEEN_MINUTES,
  0
);

/** productCatalogFailure, paymentFailure, paymentUnreachable */
const placeOrderFailures = countByService(
  'place_order_failures',
  'PlaceOrder failures',
  'traces-*',
  'span.name == "oteldemo.CheckoutService/PlaceOrder" AND attributes.event.outcome == "failure"',
  FIFTEEN_MINUTES,
  0
);

/** paymentFailure */
const paymentChargeFailures = countByService(
  'payment_charge_failures',
  'Payment Charge failures',
  'traces-*',
  'service.name == "payment" AND span.name == "oteldemo.PaymentService/Charge" AND attributes.event.outcome == "failure"',
  FIFTEEN_MINUTES,
  0
);

/** paymentUnreachable */
const checkoutPaymentCalls = countByService(
  'checkout_payment_calls',
  'Checkout Charge failures',
  'traces-*',
  'service.name == "checkout" AND kind == "Client" AND span.name == "oteldemo.PaymentService/Charge" AND attributes.event.outcome == "failure"',
  FIFTEEN_MINUTES,
  CHECKOUT_CHARGE_FAILURES
);

/** paymentFailure. "Invalid token" is logged by `payment`, so the group is `payment`. */
const checkoutChargeErrors = countByService(
  'checkout_charge_errors',
  'Invalid token logs',
  'logs-*',
  logPhrase('Invalid token'),
  FIFTEEN_MINUTES,
  0
);

/** cartFailure */
const cartUpdateSlow = countByService(
  'cart_update_slow',
  'Cart updates above 5s',
  'traces-*',
  `${CART_UPDATES} AND duration > ${CART_UPDATE_SLOW_NANOS}`,
  FIVE_MINUTES,
  0
);

/** cartFailure */
const cartUpdateFailures = countByService(
  'cart_update_failures',
  'Cart update failures',
  'traces-*',
  `${CART_UPDATES} AND attributes.event.outcome == "failure"`,
  FIFTEEN_MINUTES,
  0
);

/** recommendationCacheFailure */
const recommendationCacheMisses = countByService(
  'recommendation_cache_misses',
  'Cache miss logs',
  'logs-*',
  logPhrase('cache miss'),
  FIFTEEN_MINUTES,
  0
);

export const orcaBench: Scenario = {
  name: 'orca_bench',
  rules: [
    errorsByService,
    latencyByService,
    badEventsByService,
    adGetAdsFailures,
    logErrorsByService,
    logErrorsGlobal,
    hostErrorCount,
    orderParseErrors,
    adGcWarnings,
    containerCpu,
    hostCpu,
    kafkaConsumerLag,
    hostLogVolume,
    productGetFailures,
    catalogFault,
    productPageErrors,
    placeOrderFailures,
    paymentChargeFailures,
    checkoutPaymentCalls,
    checkoutChargeErrors,
    cartUpdateSlow,
    cartUpdateFailures,
    recommendationCacheMisses,
  ],
};
