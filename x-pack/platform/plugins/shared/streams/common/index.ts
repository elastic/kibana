/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type {
  ProcessorSuggestion,
  ProcessorPropertySuggestion,
  ProcessorSuggestionsResponse,
} from './ingest_processor_suggestions';

export {
  STREAMS_TIERED_FEATURES,
  STREAMS_TIERED_ML_FEATURE,
  STREAMS_TIERED_AI_FEATURE,
  ATTACHMENT_SUGGESTIONS_LIMIT,
  FAILURE_STORE_SELECTOR,
  STREAMS_DEFAULT_UNIT_ID,
  MAX_STATS_STREAM_NAMES,
  UNIT_METRICS_STREAM,
  UNIT_REJECTED_BEFORE_WRITE_CODE,
} from './constants';

export type { StreamDocsStat } from './doc_counts';
export {
  excludeFrozenQuery,
  kqlQuery,
  rangeQuery,
  isKqlQueryValid,
  buildEsqlFilter,
} from './query_helpers';

export {
  PRIORITIZED_CONTENT_FIELDS,
  getDefaultTextField,
  extractMessagesFromField,
} from './pattern_extraction_helpers';

export {
  type StreamsAppLocation,
  type StreamsAppLocationParams,
  getStreamsLocation,
} from './get_streams_location/get_streams_location';

export {
  MAX_RESOLVE_INDEX_PATTERN_LENGTH,
  MAX_RESOLVE_INDEX_PATTERNS,
  collectResolvedIndexNames,
  collectResolvedDataStreamNames,
} from './resolve_index_patterns';
export type { ResolvedIndexPatternMatches } from './resolve_index_patterns';

export { matchesIndexPattern } from './matches_index_pattern';
export type {
  IndexMetadataResponse,
  ResolvedDestinationIndex,
  ResolvedDestinationIndexHealth,
  ResolveUnitIndicesResponse,
} from './resolve_unit_indices';

// Types only: the request schemas pull in zod, and the server imports them from the module.
export type {
  UnitPreviewNode,
  UnitPreviewOtlpItem,
  UnitPreviewProblemEffect,
  UnitPreviewRecord,
  UnitPreviewRecordStepResult,
  UnitPreviewSampleElsewhere,
  UnitPreviewSampleProblem,
  UnitPreviewSampleReason,
  UnitPreviewSampleRequest,
  UnitPreviewSampleResponse,
  UnitPreviewSignal,
  UnitPreviewSimulatedRecord,
  UnitPreviewSimulateProblem,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
  UnitPreviewSimulateStep,
  UnitPreviewStepResult,
} from './unit_preview';
export { isUnitPreviewRecordWithinDepth } from './unit_preview_depth';

export {
  STREAMS_MAP_CHAT_SESSION_TAG,
  STREAMS_UNIT_ATTACHMENT_TYPE,
  STREAMS_UNIT_DRAFT_UI_EVENT,
  getStreamsUnitAttachmentId,
} from './unit_copilot';
export type {
  StreamsUnitAttachmentData,
  UnitDraftSetupItem,
  UnitDraftUiEventData,
} from './unit_copilot';

export type { StreamSummary } from './stream_summary';
export type { PaginatedResponse } from './pagination';
