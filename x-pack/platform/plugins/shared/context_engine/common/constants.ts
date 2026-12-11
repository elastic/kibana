/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RECALL_AI_INDEX_PREFIX } from '@kbn/context-engine-common';
import type { AiIndexType } from './http_api/ai_indices';

export const PUBLIC_API_PATH = '/api/context_engine';
export const INTERNAL_API_PATH = '/internal/context_engine';

export const AI_INDEX_PATH = `${PUBLIC_API_PATH}/ai_index`;
export const AI_INDEX_BY_ID_PATH = `${AI_INDEX_PATH}/{aiIndexId}`;
/** Id-less; ids cannot start with `_` (`AI_INDEX_ID_PATTERN`), so this never collides with `{aiIndexId}`. */
export const AI_INDEX_QUERY_PATH = `${AI_INDEX_PATH}/_query`;
export const AI_INDEX_DESCRIBE_PATH = `${AI_INDEX_BY_ID_PATH}/_describe`;
export const AI_INDEX_DREAMING_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/dreaming`;
export const DREAMING_TEMPLATES_PATH = `${INTERNAL_API_PATH}/dreaming_templates`;
export const AI_INDEX_DREAMING_RUN_PATH = `${AI_INDEX_DREAMING_PATH}/run`;
export const AI_INDEX_KI_SUMMARY_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/ki_summary`;
export const AI_INDEX_FEEDBACK_ANALYSIS_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/feedback_analysis`;
export const AI_INDEX_KI_LIST_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/kis`;
export const AI_INDEX_EXPORT_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/_export`;
export const AI_INDEX_KI_BY_ID_PATH = `${AI_INDEX_KI_LIST_PATH}/{kiId}`;
export const AI_INDEX_SUGGEST_AUTOMATION_CONTEXT_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/_suggest_automation_context`;

/** Version of the internal suggest-automation-context API, shared between route registration and the browser client. */
export const SUGGEST_AUTOMATION_CONTEXT_INTERNAL_API_VERSION = '1';

export const AI_INDEX_KI_RESTORE_PATH = `${AI_INDEX_KI_BY_ID_PATH}/_restore`;
export const AI_INDEX_REVIEW_ITEMS_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/review_items`;
export const AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH = `${AI_INDEX_REVIEW_ITEMS_PATH}/_resolve`;
export const DEFAULT_REVIEW_ITEMS_PAGE_SIZE = 50;
export const MAX_REVIEW_ITEMS_PAGE_SIZE = 100;
/** How many review items one request can resolve. */
export const MAX_REVIEW_ITEM_RESOLUTIONS = 100;
export const AI_INDEX_SPEND_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/spend`;
export const SPACE_SPEND_PATH = `${INTERNAL_API_PATH}/spend`;
/**
 * A static segment wins over `{kiId}`, so `GET` can't read a KI whose id is exactly `_groups`.
 * `PATCH`, `DELETE` and `_restore` still reach it.
 */
export const AI_INDEX_KI_GROUPS_PATH = `${AI_INDEX_KI_LIST_PATH}/_groups`;
/** A static segment wins over `{kiId}`, so `GET` can't read a KI whose id is exactly `_histogram`. */
export const AI_INDEX_KI_HISTOGRAM_PATH = `${AI_INDEX_KI_LIST_PATH}/_histogram`;
export const KI_HISTOGRAM_DAYS = 30;
/** A static segment wins over `{kiId}`, so `GET` can't read a KI whose id is exactly `_type_counts`. */
export const AI_INDEX_KI_TYPE_COUNTS_PATH = `${AI_INDEX_KI_LIST_PATH}/_type_counts`;
export const SESSION_EVENTS_SAVE_PATH = `${PUBLIC_API_PATH}/memory/_save_event`;
export const SESSION_MEMORY_FORGET_PATH = `${PUBLIC_API_PATH}/memory/_forget`;
export const SESSION_MEMORY_REMEMBER_PATH = `${PUBLIC_API_PATH}/memory/_remember`;
export const AI_INDEX_SESSION_MEMORY_EXISTS_PATH = `${INTERNAL_API_PATH}/ai_index/{aiIndexId}/session_memory/_exists`;
export const RECALL_PATH = `${PUBLIC_API_PATH}/_recall`;
/** Lists a user's live session memories. */
export const SESSION_MEMORY_LIST_PATH = `${PUBLIC_API_PATH}/memory`;

/** Shared bounds for session memory and session events HTTP routes. */
export const MAX_MEMORY_USER_ID_LENGTH = 1024;
export const MAX_MEMORY_AI_INDEX_IDS = 100;

export const MAX_SESSION_EVENTS_BODY_BYTES = 10 * 1024 * 1024;
export const MAX_SESSION_EVENTS_PER_REQUEST = 1000;
export const MAX_SESSION_EVENTS_SEARCH_SIZE = 1000;
export const MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES = 20 * 1024 * 1024;
export const MAX_SESSION_EVENT_TOOL_NAME_LENGTH = 256;
export const MAX_SESSION_EVENT_TOOL_CALLS = 128;
export const MAX_SESSION_EVENT_TIMESTAMP_LENGTH = 64;
export const MAX_SESSION_EVENT_TEXT_LENGTH = 1024 * 1024;

export const MAX_SESSION_MEMORY_SEARCH_SIZE = 1000;

/**
 * The most memories a list returns. The list is not paged: one shorter than this is complete, and
 * one of this many may have left older memories out.
 */
export const MAX_SESSION_MEMORY_LIST_SIZE = 1000;

/** Default and maximum page size when listing Knowledge Indicators for an AI index. */
export const DEFAULT_KI_PAGE_SIZE = 25;
export const MAX_KI_PAGE_SIZE = 100;
/** Page size for summary-only KI list requests, no rows. */
export const KI_SUMMARY_PAGE_SIZE = 0;

/** Default and maximum number of type groups in a KI groups response. */
export const DEFAULT_KI_GROUPS = 5;
export const MAX_KI_GROUPS = 10;
/** Upper bound of distinct types a KI type counts response returns. Matches the ES|QL default row limit. */
export const MAX_KI_TYPE_COUNTS = 1000;
/** The most patterns a KI type counts `types` filter takes. */
export const MAX_KI_TYPE_COUNTS_PATTERNS = 20;
/** The most types an `exclude_types` filter takes: the tile types plus the "Other" groups. */
export const MAX_KI_EXCLUDE_TYPES = DEFAULT_KI_GROUPS + MAX_KI_GROUPS;
/** Default and maximum number of preview rows per KI type group. */
export const DEFAULT_KI_GROUP_PREVIEW_SIZE = 3;
export const MAX_KI_GROUP_PREVIEW_SIZE = 50;

/** Also the longest type that can form a group, since the client must be able to send it back. */
export const MAX_KI_TYPE_FILTER_LENGTH = 256;
export const MAX_KI_SEARCH_QUERY_LENGTH = 256;

/** Read-only Signals routes (internal): a preaggregated grouped list and a per-group fetch. */
export const SIGNAL_GROUPS_PATH = `${INTERNAL_API_PATH}/signals/groups`;
export const SIGNALS_PATH = `${INTERNAL_API_PATH}/signals`;

/** Version of the internal Signals API, shared between route registration and the browser client. */
export const SIGNALS_INTERNAL_API_VERSION = '1';

/** Max number of tag groups returned by the grouped Signals list. */
export const MAX_SIGNAL_GROUPS = 100;

/** Default and maximum page size when fetching the individual signals in a group. */
export const DEFAULT_SIGNALS_PAGE_SIZE = 25;
export const MAX_SIGNALS_PAGE_SIZE = 100;

/** Default and maximum page size when listing improvements (one entry per improvement lineage). */
export const DEFAULT_IMPROVEMENTS_PAGE_SIZE = 25;
export const MAX_IMPROVEMENTS_PAGE_SIZE = 100;

/**
 * Version of the public AI index API, shared between the server route
 * registration and browser clients.
 */
export const AI_INDEX_API_VERSION = '2023-10-31';

/**
 * Version of internal Context Engine AI index routes.
 */
export const AI_INDEX_INTERNAL_API_VERSION = '1';

/**
 * Backing data streams and indices follow type-specific naming conventions,
 * both sharing the common `ai-index-` base.
 */
export const AI_INDEX_DEST_PREFIX = 'ai-index-';
export const AI_INDEX_DATA_STREAM_PREFIX = `${AI_INDEX_DEST_PREFIX}ds-`;
export const AI_INDEX_INDEX_PREFIX = `${AI_INDEX_DEST_PREFIX}idx-`;

/**
 * Storage type used for AI indexes created from the UI. The `data_stream` type still exists
 * and is supported by the API/server for solutions and expert users; only the UI is defaulted.
 */
export const DEFAULT_AI_INDEX_TYPE: AiIndexType = 'index';

/**
 * Hard limit on the number of AI indices returned by the list API.
 * TODO: Remove this limit (or make it configurable) and add pagination support to List API.
 */
export const MAX_AI_INDICES = 100;

export const MAX_AI_INDEX_ID_LENGTH = 256;
export const MAX_AI_INDEX_FEEDBACK_AGENT_ID_LENGTH = 256;
export const MAX_AI_INDEX_DESCRIPTION_LENGTH = 2048;
export const MAX_AI_INDEX_DEST_VALUE_LENGTH = 1024;
export const MAX_INDEX_NAME_BYTES = 255;
export const MAX_AI_INDEX_AUTOMATION_LENGTH = 1024;
export const MAX_AI_INDEX_SOURCE_VALUE_LENGTH = 10240;
export const MAX_AI_INDEX_AUTOMATIONS = 100;
export const MAX_AI_INDEX_SOURCES = 100;
export const MAX_AI_INDEX_TRACES = 100;
export const MAX_AI_INDEX_TRACE_VALUE_LENGTH = 10240;
/** Cap on comma-separated index/data-stream/alias expressions inside a single 'index' trace value. */
export const MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS = 50;

/** AI-index ES|QL query API bounds. */
export const MAX_AI_INDEX_QUERY_LENGTH = 10000;
export const MAX_AI_INDEX_QUERY_PARAMS = 100;
export const MAX_AI_INDEX_QUERY_PARAM_KEY_LENGTH = 256;
export const MAX_AI_INDEX_QUERY_PARAM_VALUE_LENGTH = 4096;
export const MAX_AI_INDEX_USER_ID_LENGTH = 256;

/** Row limit the server always enforces; a larger trailing `LIMIT` in the query is capped to it. */
export const DEFAULT_AI_INDEX_QUERY_LIMIT = 100;
export const MAX_AI_INDEX_QUERY_LIMIT = 1000;
export const MAX_AI_INDEX_QUERY_RESPONSE_BYTES = 20 * 1024 * 1024;
export const AI_INDEX_EXPORT_PAGE_SIZE = 1000;
export const AI_INDEX_EXPORT_AS_OF_MARGIN_MS = 60 * 1000;

/** AI-index describe API bounds. */
export const MAX_AI_INDEX_DESCRIBE_FIELDS = 500;
/** Byte cap per `_mapping` / `_field_caps` response; field cap applies after download. */
export const MAX_AI_INDEX_DESCRIBE_METADATA_BYTES = 20 * 1024 * 1024;
export const MAX_AI_INDEX_DESCRIBE_TYPE_COUNTS = 20;
export const MAX_AI_INDEX_DESCRIBE_TAG_COUNTS = 20;

export const MAX_RECALL_SESSION_IDS = 100;
export const MAX_RECALL_RESULTS = 100;
export const MAX_RECALL_INCLUDE_ITEMS = MAX_MEMORY_AI_INDEX_IDS + 2;
export const MAX_RECALL_INCLUDE_ENTRY_LENGTH =
  RECALL_AI_INDEX_PREFIX.length + MAX_AI_INDEX_ID_LENGTH;

export const MAX_FEEDBACK_ANALYSIS_INTERVAL_LENGTH = 16;
export const MAX_FEEDBACK_ANALYSIS_TIME_RANGE_FROM_LENGTH = 64;
export const MAX_FEEDBACK_ANALYSIS_SIGNAL_FILTER_LENGTH = 4096;

/** Floor on the feedback-analysis schedule interval. */
export const MIN_FEEDBACK_ANALYSIS_INTERVAL_MINUTES = 15;

/** Applied when a feedback-analysis block omits the corresponding field. */
export const DEFAULT_FEEDBACK_ANALYSIS_INTERVAL = '24h';
export const DEFAULT_FEEDBACK_ANALYSIS_SIGNAL_TIME_RANGE_FROM = 'now-30d';

/** Cap on the ranked pattern groups handed to a run. */
export const MAX_ANALYSIS_SIGNAL_GROUPS = 25;

/** Cap on the signal ids recorded per group. */
export const MAX_GROUP_SIGNAL_IDS = 20;

/** Cap on the proposals one run may record. */
export const MAX_IMPROVEMENTS_PER_RUN = 25;

/** Bounds on the free text a run may attach to a proposal. */
export const MAX_IMPROVEMENT_TITLE_LENGTH = 512;
export const MAX_IMPROVEMENT_RATIONALE_LENGTH = 4096;

/** Advanced setting that gates the Context Engine feedback loop. */
export const CONTEXT_ENGINE_FEEDBACK_LOOP_ENABLED_SETTING_ID = 'contextEngine:feedbackLoopEnabled';

/** Temporary advanced setting that shows the AI index setup wizard while its steps are built. */
export const CONTEXT_ENGINE_SETUP_WIZARD_ENABLED_SETTING_ID = 'contextEngine:setupWizardEnabled';

/** Task Manager type, id, and schedule for the global signal-generation task. */
export const SIGNAL_GENERATOR_TASK_TYPE = 'contextEngine:signalGenerator';
export const SIGNAL_GENERATOR_TASK_ID = 'contextengine-signal-generator';
export const SIGNAL_GENERATOR_SCHEDULE_INTERVAL = '1h';

/** Skill id of the feedback loop's own analysis skill; rounds that load it are excluded from signal generation. */
export const ANALYZE_AND_IMPROVE_SKILL_ID = 'analyze-and-improve';

/**
 * Prefix for the per-space Agent Builder OTel traces indices (one per Kibana space). Kept
 * in-plugin — mirrors Agent Builder's exported `buildAgentBuilderTracesIndexPattern` contract —
 * so Context Engine does not take a dependency on `@kbn/agent-builder-plugin`.
 */
export const AGENT_BUILDER_TRACES_INDEX_PREFIX = 'traces-agent_builder.otel-';

/** The Agent Builder OTel traces index name for a given Kibana space. */
export const buildAgentBuilderTracesIndexName = (spaceId: string): string =>
  `${AGENT_BUILDER_TRACES_INDEX_PREFIX}${spaceId}`;
