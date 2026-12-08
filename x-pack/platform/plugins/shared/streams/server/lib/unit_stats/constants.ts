/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_STREAMS_UNIT_STATS_COMPONENTS } from '@kbn/streams-schema';

/**
 * Stream, field names and the window for unit stats, in one place.
 *
 * Each document is a delta over `start_timestamp` to `@timestamp`, and the pipeline
 * writes one metric per document.
 */

/** The stats queries and the existence probe both use the exact name. */
export { UNIT_METRICS_STREAM } from '../../../common/constants';

export const UNIT_STATS_DEFAULT_WINDOW_MS = 15 * 60 * 1000;

/** ES|QL returns at most this many rows and truncates silently, with no warning. */
export const ESQL_MAX_ROWS = 10_000;

export const UNIT_STATS_REQUEST_TIMEOUT_MS = 30_000;

export const UNIT_ID_FIELD = 'resource.attributes.unit.id';

export const CONFIG_HASH_FIELD = 'resource.attributes.streams.config.hash';

export const DIRECTION_FIELD = 'attributes.direction';
export const OUTCOME_FIELD = 'attributes.outcome';
/**
 * The outcome of a document that an Elasticsearch destination redirected to the failure store. The
 * exporter reports such a document twice, here and under its `failed_*` outcome.
 */
export const FAILURE_STORE_OUTCOME = 'failure_store';
/**
 * Says what became of a `failure_store` row's document. `used`: it went to the failure store, and
 * the exporter also counted it as a success. Any other value (`not_enabled`, `failed`): it did not,
 * and the exporter also counted it under its `failed_*` outcome.
 */
export const FAILURE_STORE_FIELD = 'attributes.failure_store';
export const FAILURE_STORE_USED = 'used';

export const DESTINATION_ID_FIELD = 'scope.attributes.streams.destination.id';
/**
 * The collection a destination wrote to, as the exporter reports it: the data stream or index of
 * an Elasticsearch document. A failure of a whole request has none.
 */
export const COLLECTION_NAME_FIELD = 'attributes.db.collection.name';
/**
 * The reason of a rejected document, as the Elasticsearch exporter reports it with its own error
 * type, for example `security_exception`. A failure of a whole request has none.
 */
export const ERROR_TYPE_FIELD = 'attributes.error.type';
/** Set on a rejected item only, so a stream with no failures yet has no such field. */
export const HTTP_STATUS_CODE_FIELD = 'attributes.http.response.status_code';
export const DESTINATION_ITEMS_FIELD = 'metrics.streams.destination.items';
export const DESTINATION_DURATION_FIELD = 'metrics.streams.destination.duration';

/**
 * Source metrics come from the ingest collector, not from a unit collector. They have no scope
 * attributes, so the `scope.attributes.streams.*` paths above match nothing for a source, and no
 * config hash. The source id and the outcome are datapoint attributes.
 */
export const SOURCE_ID_FIELD = 'attributes.source.id';
export const SOURCE_ITEMS_FIELD = 'metrics.streams.source.items';
/**
 * One per request a source completed, with the HTTP status of the answer. The collector maps a
 * gRPC status to its HTTP one (Unauthenticated 401, PermissionDenied 403, ResourceExhausted 429).
 */
export const SOURCE_REQUESTS_FIELD = 'metrics.streams.source.requests';
export const SOURCE_STATUS_CODE_FIELD = 'attributes.status_code';
/** The outcome of a source request that was not answered with a 2xx or a 3xx. */
export const SOURCE_FAILURE_OUTCOME = 'failure';
/** The HTTP status of each class of failed source requests. */
export const SOURCE_FAILURE_CLASS_STATUS = {
  authentication: 401,
  authorization: 403,
  throttled: 429,
} as const;

/** The telemetry calls a processor a step. */
export const STEP_ID_FIELD = 'scope.attributes.streams.step.id';
export const STEP_PIPELINE_ID_FIELD = 'scope.attributes.streams.pipeline.id';
/** Set only on a step that runs in a route pipeline. The full path: the short name is also a datapoint attribute of the route metrics. */
export const STEP_ROUTE_INDEX_FIELD = 'scope.attributes.streams.route.index';
export const STEP_ITEMS_FIELD = 'metrics.streams.step.items';
export const STEP_DURATION_FIELD = 'metrics.streams.step.duration';

/**
 * The unit heartbeat: the collector reports its uptime every export interval, with or without
 * traffic. The field is a counter, so a query can test it for presence but not aggregate it.
 */
export const UNIT_UPTIME_FIELD = 'metrics.streams.unit.uptime';

/** A unit whose newest heartbeat is older than this is down. The export interval is 30 seconds. */
export const UNIT_HEARTBEAT_DOWN_THRESHOLD_MS = 2 * 60 * 1000;

/** How far back to look for a heartbeat. A unit that has been silent for longer has none. */
export const UNIT_HEARTBEAT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

/**
 * How long after it is first published a unit may still be starting, so a missing heartbeat is not down yet. It
 * has to cover the publish, the rollout, the pod becoming ready, the first export interval and
 * indexing.
 */
export const NEW_UNIT_COME_UP_PERIOD_MS = 10 * 60 * 1000;

/** Columns the stats queries return and the mappers read into the response. */
export const STATS_COLUMN = {
  id: 'id',
  step: 'step',
  pipeline: 'pipeline',
  routeIndex: 'route_index',
  bucket: 'bucket',
  incomingRate: 'incoming_rate',
  failedRate: 'failed_rate',
  attemptsRate: 'attempts_rate',
  authenticationRate: 'authentication_rate',
  authorizationRate: 'authorization_rate',
  collection: 'collection',
  documents: 'documents',
  reason: 'reason',
  acceptedRate: 'accepted_rate',
  avgLatency: 'avg_latency',
  sumItems: 'sum_items',
  totalItems: 'total_items',
  failedItems: 'failed_items',
  authenticationItems: 'authentication_items',
  authorizationItems: 'authorization_items',
  avgDurationPerItem: 'avg_duration_per_item',
  lastSeen: 'last_seen',
  statusCode: 'status_code',
  outcome: 'outcome',
  requests: 'requests',
  coveredFrom: 'covered_from',
  totalRequests: 'total_requests',
  failedRequests: 'failed_requests',
  authenticationRequests: 'authentication_requests',
  authorizationRequests: 'authorization_requests',
  throttledRequests: 'throttled_requests',
} as const;

/**
 * The most causes one failure rate lists in its breakdown, the ones with the highest rates. A
 * destination can write to many collections, because a pattern built from record values can create
 * many data streams, and the response must stay small.
 */
export const MAX_FAILURE_BREAKDOWN_ENTRIES = 25;

/** The bucket count a series aims for, as Discover's auto interval does with a bar target. */
export const SERIES_TARGET_BUCKETS = 50;

/**
 * The most buckets a series can have. One series query returns one row per id and bucket (and
 * a partial bucket at each end), so the cap keeps every id of one request within `ESQL_MAX_ROWS`
 * and no query needs to be split.
 */
export const SERIES_MAX_BUCKETS = Math.floor(ESQL_MAX_ROWS / MAX_STREAMS_UNIT_STATS_COMPONENTS) - 1;

/** The export interval. A bucket is never narrower. */
export const SERIES_MIN_BUCKET_MS = 10_000;

/** UCUM units. Durations are natively in seconds, so no conversion happens. */
export const ITEM_UNIT = '{item}';
/** What an S3 failure rate counts: upload attempts, not items. */
export const REQUEST_UNIT = '{request}';
export const SECONDS_UNIT = 's';
/** A share of attempts, 100 being all of them. */
export const PERCENT_UNIT = '%';
export const RATE_TIME_UNIT = 's';
