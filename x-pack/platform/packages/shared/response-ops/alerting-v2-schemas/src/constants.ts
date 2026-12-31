/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_ARTIFACT_DATA_BYTES } from '@kbn/alerting-v2-constants';

/** Maximum number of consecutive breaches before transition */
export const MAX_CONSECUTIVE_BREACHES = 1000;

export const MAX_ESQL_QUERY_LENGTH = 10000;

/** Maximum allowed duration for schedule and timeframe fields */
export const MAX_DURATION = '365d';

/**
 * Maximum length of a duration string. The longest value {@link MAX_DURATION}
 * admits is 13 characters (`31536000000ms`); the headroom is deliberate.
 */
export const MAX_DURATION_LENGTH = 32;

/** Minimum allowed interval for schedule.every */
export const MIN_SCHEDULE_INTERVAL = '5s';

/**
 * Default value of `xpack.alerting_v2.rules.minimumScheduleInterval`. Shared
 * between the server config (as its `defaultValue`) and the rule form UI so the
 * client validates `schedule.every` against the same minimum the server enforces
 * on a default deployment.
 */
export const DEFAULT_MINIMUM_SCHEDULE_INTERVAL = '1m';

/** Maximum resources processed in one filter-based bulk operation (select-all). */
export const BULK_FILTER_MAX_RESOURCES = 10_000;

/**
 * Maximum length for entity identifiers (rule, action policy, episode, insight,
 * workflow connector). Aligned with other Kibana saved-object identifier limits.
 */
export const ID_MAX_LENGTH = 150;

/**
 * Characters the Tags filter may spend on its `rule.id IN (...)` list: half of the 1,000,000
 * characters Elasticsearch accepts in one ES|QL statement, leaving the rest for the query itself.
 */
const RULE_TAG_RESOLUTION_MAX_ID_LIST_LENGTH = 500_000;

/**
 * Maximum rule IDs one tags-to-rule-IDs resolution may return before it is rejected, so the IDs
 * fit the ES|QL statement at the longest allowed ID (quoted and comma-separated).
 */
export const RULE_TAG_RESOLUTION_MAX_IDS = Math.floor(
  RULE_TAG_RESOLUTION_MAX_ID_LIST_LENGTH / (ID_MAX_LENGTH + '"", '.length)
);

/**
 * Maximum length for an alert series id. A series id is base64url of a payload
 * holding a space id, an owner (up to `ID_MAX_LENGTH` characters) and a 64
 * character hash, so even a multi-byte external `source` stays far below this.
 * Space ids have no length limit of their own, hence the headroom.
 */
export const SERIES_ID_MAX_LENGTH = 2048;

/** Maximum length for KQL/filter query strings (e.g. action policy matcher, bulk operation filter). */
export const MAX_KQL_LENGTH = 4096;

/** Maximum length for free-text search strings. */
export const MAX_SEARCH_LENGTH = 256;

/**
 * Maximum number of rule ids returned in the `sample` array of a by-query
 * bulk operation dry-run response. Large enough for meaningful spot-checks,
 * small enough to keep response payloads bounded.
 */
export const BULK_QUERY_SAMPLE_SIZE = 100;

/** Maximum length for an Elasticsearch field name (e.g. `host.name`, `service.environment`). */
export const MAX_FIELD_NAME_LENGTH = 256;

/** Maximum number of fields used to group alerts (rule grouping, action policy group_by). */
export const MAX_GROUPING_FIELDS = 16;

/** Maximum number of items processed in a single bulk-action request body. */
export const MAX_BULK_ITEMS = 100;

/** Maximum length for human-readable name fields (rule name, action policy name). */
export const MAX_NAME_LENGTH = 256;

/** Maximum length for a rule builder type. Enforced by the rule write schemas and by `registerBuilderType`. */
export const MAX_BUILDER_TYPE_LENGTH = 64;

/**
 * Maximum length for episode attachment display labels (`episode.label`).
 * Sized for `{ruleName} alert for {groupName}` where each name is at most
 * {@link MAX_NAME_LENGTH}, plus room for the connecting phrase.
 */
export const MAX_EPISODE_LABEL_LENGTH = MAX_NAME_LENGTH * 2 + 32;

/** Maximum length for human-readable description fields (rule description, action policy description). */
export const MAX_DESCRIPTION_LENGTH = 1024;

/** Maximum length of an alert reason template. */
export const MAX_REASON_TEMPLATE_LENGTH = 1024;

/** Maximum length for an external alert `fingerprint`, the caller's own series key. */
export const MAX_FINGERPRINT_LENGTH = 1024;

/** Maximum number of fields named in `fingerprint_fields` on external alert ingest. */
export const MAX_FINGERPRINT_FIELDS = 10;

/** Maximum number of keys in the open `data` bag on external alert ingest. */
export const MAX_ALERT_EVENT_DATA_KEYS = 100;

/**
 * Maximum number of fields in an artifact's `data` record. Well above what any
 * artifact type needs today, but it keeps the record bounded so the per-field
 * limits cannot be sidestepped by sending many small fields instead of one
 * large one.
 */
export const MAX_ARTIFACT_DATA_FIELDS = 32;

/**
 * Maximum length of an artifact's `data` record once JSON-serialized. This is
 * the envelope ceiling for every artifact type, registered or not; registered
 * types apply their own, tighter `dataSchema` on top. It must stay above the
 * largest bound any registered type allows so a rollback of the owning plugin
 * cannot fail writes.
 */
export const MAX_ARTIFACT_DATA_LENGTH = MAX_ARTIFACT_DATA_BYTES;

/** Maximum number of destinations per action policy. */
export const ACTION_POLICY_MAX_DESTINATIONS = 10;

/** Maximum number of alerts in a test notification payload. */
export const ACTION_POLICY_TEST_MAX_ALERTS = 100;

/** Maximum number of items any list endpoint returns per page. */
export const MAX_PER_PAGE = 100;

/** Maximum number of execution-history events returned per page (rule + action policy streams). */
export const EXECUTION_HISTORY_MAX_PER_PAGE = MAX_PER_PAGE;

/** Default number of execution-history events returned per page when `per_page` is omitted. */
export const EXECUTION_HISTORY_DEFAULT_PER_PAGE = 20;

/**
 * Maximum number of events that can be paged through.
 */
export const EXECUTION_HISTORY_MAX_RESULT_WINDOW = 10_000;

/**
 * Maximum number of rule ids accepted by the execution-history rule-id
 * filter.
 */
export const EXECUTION_HISTORY_MAX_RULE_ID_FILTER = 50;

/** Maximum number of rule templates returned per page. */
export const RULE_TEMPLATE_MAX_PER_PAGE = MAX_PER_PAGE;

/** Default number of items returned per page by the rule, action policy and rule template list APIs. */
export const FIND_DEFAULT_PER_PAGE = 20;

/**
 * Maximum number of items that can be paged through on the rule, action policy
 * and rule template list APIs (`page * per_page`). Mirrors the Elasticsearch
 * default `index.max_result_window`.
 */
export const FIND_MAX_RESULT_WINDOW = 10_000;

/**
 * Maximum length of the `episode_data` JSON string snapshotted into an episode
 * attachment. Bounds open-ended user JSON so attachment payloads stay finite.
 */
export const MAX_EPISODE_DATA_LENGTH = 32_000;

/** Maximum number of rule change-history events returned per page. */
export const RULE_CHANGE_HISTORY_MAX_PER_PAGE = MAX_PER_PAGE;

/** Default number of rule change-history events returned per page when `per_page` is omitted. */
export const RULE_CHANGE_HISTORY_DEFAULT_PER_PAGE = 20;

/**
 * Maximum number of rule change-history events that can be paged through.
 */
export const RULE_CHANGE_HISTORY_MAX_RESULT_WINDOW = 10_000;

/**
 * Canonical alert event severity levels, ordered from least to most severe.
 */
export const SEVERITY_LEVELS = ['info', 'low', 'medium', 'high', 'critical'] as const;

/**
 * Systems an external source can receive events from.
 */
export const EXTERNAL_SOURCE_TYPES = ['datadog'] as const;
