/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RESOURCE_ATTRIBUTES_DEPLOYMENT_ENVIRONMENT_NAME,
  SERVICE_ENVIRONMENT,
} from '@kbn/apm-types';

/**
 * The environment fields of the OTel indices: `service.environment` aliases the deprecated
 * `deployment.environment`, which newer SDKs replace with `deployment.environment.name`.
 */
export const ENVIRONMENT_FIELDS: readonly string[] = [
  SERVICE_ENVIRONMENT,
  RESOURCE_ATTRIBUTES_DEPLOYMENT_ENVIRONMENT_NAME,
];

/** Local indices only: remote clusters are not searched. */
export const OTEL_LOGS_INDEX = 'logs-*.otel-*';
export const OTEL_TRACES_INDEX = 'traces-*.otel-*';

/**
 * The session replay records, which `OTEL_LOGS_INDEX` matches too (see `EVENT_REPLAY_EVENT`).
 */
export const OTEL_REPLAY_LOGS_INDEX = 'logs-rum.replay.otel-*';

/**
 * Dedicated client OTel data streams sorted by service and session (`*-client.otel@template` in ES).
 */
export const OTEL_BROWSER_LOGS_INDEX = 'logs-browser.otel-*';
export const OTEL_BROWSER_TRACES_INDEX = 'traces-browser.otel-*';
export const OTEL_MOBILE_LOGS_INDICES = [
  'logs-android.otel-*',
  'logs-ios.otel-*',
  'logs-react_native.otel-*',
] as const;
export const OTEL_MOBILE_TRACES_INDICES = [
  'traces-android.otel-*',
  'traces-ios.otel-*',
  'traces-react_native.otel-*',
] as const;

/**
 * The logs without the replay records, for a query that counts what users did: a replay record
 * carries the session's id and application but not its sampling rate, so it would count the
 * session once more as one recorded in full, and outnumbers the telemetry by orders of magnitude.
 * The `-` leaves an index out of an ES|QL `FROM`.
 */
export const OTEL_TELEMETRY_LOGS_INDEX = `${OTEL_LOGS_INDEX},-${OTEL_REPLAY_LOGS_INDEX}`;

/** Browser telemetry sources: excludes session replay and mobile-only client data streams. */
export const OTEL_BROWSER_SESSION_SOURCES = [
  OTEL_TRACES_INDEX,
  ...OTEL_MOBILE_TRACES_INDICES.map((index) => `-${index}`),
  OTEL_LOGS_INDEX,
  `-${OTEL_REPLAY_LOGS_INDEX}`,
  ...OTEL_MOBILE_LOGS_INDICES.map((index) => `-${index}`),
].join(', ');

/** Mobile telemetry sources: excludes session replay and browser-only client data streams. */
export const OTEL_MOBILE_TELEMETRY_LOGS_INDEX = [
  OTEL_LOGS_INDEX,
  `-${OTEL_REPLAY_LOGS_INDEX}`,
  `-${OTEL_BROWSER_LOGS_INDEX}`,
].join(', ');

export const OTEL_MOBILE_TRACES_INDEX = [OTEL_TRACES_INDEX, `-${OTEL_BROWSER_TRACES_INDEX}`].join(
  ', '
);

export const OTEL_MOBILE_SESSION_SOURCES = [
  OTEL_MOBILE_TRACES_INDEX,
  OTEL_MOBILE_TELEMETRY_LOGS_INDEX,
].join(', ');

/**
 * The signal of an OTel data stream's documents, a `constant_keyword`: unlike the index name, it
 * survives the renames of searchable snapshots (`restored-`, `partial-`).
 */
export const DATA_STREAM_TYPE = 'data_stream.type';
export const LOGS_DATA_STREAM_TYPE = 'logs';

/** `telemetry.sdk.language` of the browser SDKs; the OTel indices also hold backend services. */
export const BROWSER_SDK_LANGUAGE = 'webjs';

/** `telemetry.distro.name` of the Elastic distributions, EDOT Android and iOS included. */
export const ELASTIC_DISTRO_NAME = 'elastic';

export const TELEMETRY_DISTRO_NAME = 'telemetry.distro.name';
/** The resource's `os.name`; not `os.type`, which is `linux` on Android and `darwin` on iOS. */
export const OS_NAME = 'os.name';
/** `os.name` per mobile platform: EDOT iOS takes it from `UIDevice.systemName`, `iPadOS` on iPads. */
export const MOBILE_OS_NAMES = {
  android: ['Android'],
  ios: ['iOS', 'iPadOS'],
} as const;
export type MobilePlatform = keyof typeof MOBILE_OS_NAMES;

/** EDOT Android and EDOT iOS crash events; EDOT iOS names them `crash` with legacy names. */
export const CRASH_EVENTS = ['app.crash', 'crash'] as const;
/** Taps, as EDOT React Native records them. */
export const EVENT_WIDGET_CLICK = 'app.widget.click';
/** Taps outside any widget, as EDOT Android records them. */
export const EVENT_SCREEN_CLICK = 'app.screen.click';
/** The event the mobile SDKs send as the app changes state, with its `app.state` attribute. */
export const EVENT_DEVICE_APP_LIFECYCLE = 'device.app.lifecycle';
/** The span of a screen shown, proposed to EDOT Android and EDOT iOS. */
export const SCREEN_LOAD_SPAN = 'elastic.app.screen.load';
/** One per screen view, when the user leaves it, with its frame counts; see `MOBILE_FIELDS`. */
export const SCREEN_RENDERING_EVENT = 'elastic.app.screen.rendering';
export const APP_SCREEN_NAME = 'app.screen.name';
export const APP_WIDGET_NAME = 'app.widget.name';
export const APP_WIDGET_ID = 'app.widget.id';
/** A log record's text and level, in the OTel logs indices. */
export const OTEL_LOG_BODY = 'body.text';
export const OTEL_SEVERITY_TEXT = 'severity_text';
export const OTEL_SEVERITY_NUMBER = 'severity_number';
/** The lowest OTel severity number of a warning: `WARN` is 13 to 16, then `ERROR` and `FATAL`. */
export const OTEL_SEVERITY_WARN = 13;
/** A span's duration in nanoseconds, in the OTel traces indices. */
export const OTEL_SPAN_DURATION = 'duration';
/** The instrumentation scope of EDOT iOS view controller spans: one per screen shown. */
export const VIEW_CONTROLLER_SCOPE = 'UIViewController';
export const OTEL_SCOPE_NAME = 'scope.name';
/** When the SDK observed a log record; only the OTel logs indices map it, as `date_nanos`. */
export const OTEL_OBSERVED_TIMESTAMP = 'observed_timestamp';

/**
 * An attribute as stored in the OTel indices, e.g. `attributes.session.id`. Queries can use the
 * unprefixed name, which the templates' passthrough objects resolve to the highest-priority
 * scope that maps it; the session summaries group by the stored fields so that a scope mapping
 * the same name can't change which value a session is keyed on.
 */
export const attributeField = (name: string): string => `attributes.${name}`;
/** A resource attribute as stored in the OTel indices, e.g. `resource.attributes.service.name`. */
export const resourceAttributeField = (name: string): string => `resource.attributes.${name}`;

/**
 * The low-cardinality route of the page a browser record was written on, like `/products/{slug}`:
 * EDOT Browser adds it to logs, except to resource timings. `@kbn/apm-types` doesn't name it.
 */
export const URL_TEMPLATE = 'url.template';

/** One per install of a mobile app, which `@kbn/apm-types` doesn't name. */
export const APP_INSTALLATION_ID = 'app.installation.id';

/** Span name in the OTel traces indices; events are named in `event_name` instead. */
export const OTEL_SPAN_NAME = 'name';
export const OTEL_SPAN_ID = 'span_id';
export const OTEL_TRACE_ID = 'trace_id';

export const WEB_VITAL_NAME = 'browser.web_vital.name';
export const WEB_VITAL_VALUE = 'browser.web_vital.value';

/** End of the load event, in milliseconds from the start of the navigation. */
export const NAVIGATION_TIMING_LOAD_EVENT_END = 'browser.navigation_timing.load_event_end';

/** EDOT Browser event names: an `event_name` in the logs, or a span name in the traces. */
export const EVENT_NAVIGATION_TIMING = 'browser.navigation_timing';
export const EVENT_WEB_VITAL = 'browser.web_vital';
export const EVENT_EXCEPTION = 'exception';
/** EDOT Browser's span of a page load, from its navigation start to its load event. */
export const EVENT_DOCUMENT_LOAD = 'documentLoad';
export const EVENT_NAVIGATION = 'browser.navigation';
export const EVENT_CLICK = 'click';
export const EVENT_USER_ACTION_CLICK = 'browser.user_action.click';
export const EVENT_RESOURCE_TIMING = 'browser.resource_timing';

/**
 * EDOT Browser frustration signals, one log event per occurrence, timestamped at the first click.
 * Not clicks: the clicks they summarize are `browser.user_action.click` events already.
 */
export const EVENT_RAGE_CLICK = 'elastic.frustration.rage_click';
export const EVENT_DEAD_CLICK = 'elastic.frustration.dead_click';
export const EVENT_ERROR_CLICK = 'elastic.frustration.error_click';
export const FRUSTRATION_EVENTS = [EVENT_RAGE_CLICK, EVENT_DEAD_CLICK, EVENT_ERROR_CLICK] as const;

/**
 * EDOT Browser session replay records, which share the session and application of the telemetry
 * and are written to `logs-rum.replay.otel-*`, a match of `OTEL_LOGS_INDEX`. A recording is one
 * `elastic.replay.event` per rrweb event, so it outnumbers the telemetry of its session by orders
 * of magnitude, and one `elastic.replay.start` per recorded segment.
 * Neither is user activity: sessions count only the start records, to know that a replay exists.
 */
export const EVENT_REPLAY_EVENT = 'elastic.replay.event';
export const EVENT_REPLAY_START = 'elastic.replay.start';

/** Where the replay records are written. */
export const REPLAY_INDEX = 'logs-rum.replay.otel-*';

/**
 * Attributes of a replay record. A segment is the recording of one page load of one browser tab;
 * its events are numbered from 0 by `REPLAY_SEQUENCE`. An event too large for one record is split
 * into `REPLAY_CHUNK_COUNT` records, numbered by `REPLAY_CHUNK_INDEX`, that share its sequence. A
 * `REPLAY_PACKED` body is the event deflated by `@rrweb/packer` instead of plain JSON.
 */
export const REPLAY_SEGMENT_ID = 'elastic.replay.segment.id';
export const REPLAY_SEQUENCE = 'elastic.replay.sequence';
export const REPLAY_CHUNK_INDEX = 'elastic.replay.chunk.index';
export const REPLAY_CHUNK_COUNT = 'elastic.replay.chunk.count';
export const REPLAY_PACKED = 'elastic.replay.packed';
export const REPLAY_FORMAT = 'elastic.replay.format';
export const REPLAY_EVENT_TYPE = 'elastic.replay.event.type';
export const REPLAY_FORMAT_MP4_H264 = 'mp4/h264';
export const BROWSER_TAB_ID = 'browser.tab.id';

/**
 * Page loads and in-app navigations, which sessions count as page views: EDOT Browser logs
 * `browser.navigation` for both. Not its `documentLoad` span, which repeats the page load's.
 */
export const PAGE_VIEW_EVENTS = [EVENT_NAVIGATION] as const;
export const CLICK_EVENTS = [EVENT_CLICK, EVENT_USER_ACTION_CLICK] as const;

/** Clicks in a rage click burst. */
export const FRUSTRATION_CLICK_COUNT = 'elastic.frustration.click_count';

/** Fields of the browser events, not in `@kbn/apm-types`. */
export const EXCEPTION_STACKTRACE = 'exception.stacktrace';
export const RESOURCE_TIMING_DURATION = 'browser.resource_timing.duration';
export const RESOURCE_TIMING_INITIATOR_TYPE = 'browser.resource_timing.initiator_type';
export const RESOURCE_TIMING_RENDER_BLOCKING_STATUS =
  'browser.resource_timing.render_blocking_status';
export const RESOURCE_TIMING_TRANSFER_SIZE = 'browser.resource_timing.transfer_size';
export const RENDER_BLOCKING_STATUS_BLOCKING = 'blocking';
/**
 * The Resource Timing values, in milliseconds from the page's time origin, of resources and, on
 * `browser.navigation_timing` events, of the page document itself.
 */
export const RESOURCE_TIMING_FETCH_START = 'browser.resource_timing.fetch_start';
export const RESOURCE_TIMING_DOMAIN_LOOKUP_START = 'browser.resource_timing.domain_lookup_start';
export const RESOURCE_TIMING_DOMAIN_LOOKUP_END = 'browser.resource_timing.domain_lookup_end';
export const RESOURCE_TIMING_CONNECT_START = 'browser.resource_timing.connect_start';
export const RESOURCE_TIMING_CONNECT_END = 'browser.resource_timing.connect_end';
export const RESOURCE_TIMING_SECURE_CONNECTION_START =
  'browser.resource_timing.secure_connection_start';
export const RESOURCE_TIMING_REQUEST_START = 'browser.resource_timing.request_start';
export const RESOURCE_TIMING_RESPONSE_START = 'browser.resource_timing.response_start';
export const RESOURCE_TIMING_RESPONSE_END = 'browser.resource_timing.response_end';
export const RESOURCE_TIMING_DECODED_BODY_SIZE = 'browser.resource_timing.decoded_body_size';
export const RESOURCE_TIMING_ENCODED_BODY_SIZE = 'browser.resource_timing.encoded_body_size';
export const RESOURCE_TIMING_NEXT_HOP_PROTOCOL = 'browser.resource_timing.next_hop_protocol';
export const NAVIGATION_TIMING_DOM_CONTENT_LOADED_EVENT_END =
  'browser.navigation_timing.dom_content_loaded_event_end';
export const BROWSER_CSS_SELECTOR = 'browser.css_selector';
/** `false` on the `browser.navigation` of a page load, `true` on an in-app navigation. */
export const BROWSER_NAVIGATION_SAME_DOCUMENT = 'browser.navigation.same_document';
export const BROWSER_TAG_NAME = 'browser.tag_name';
/** The readable name EDOT Browser gives a clicked element, on `browser.user_action.click`. */
export const BROWSER_USER_ACTION_NAME = 'browser.user_action.name';
/** Where that name comes from: `attribute`, `label`, `text` or `selector`. */
export const BROWSER_USER_ACTION_NAME_SOURCE = 'browser.user_action.name_source';

/** Resource attributes describing the browser, as stored in the OTel indices. */

export const SPAN_KIND_CLIENT = 'Client';
export const SPAN_STATUS_ERROR = 'Error';
