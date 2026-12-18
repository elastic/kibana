/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  resolveNightshiftModel,
  type NightshiftModelRestriction,
  type ResolveNightshiftModelOptions,
} from './src/resolve_nightshift_model';
export {
  getNightshiftConfiguredModels,
  resolveNightshiftModelForRequest,
  type NightshiftInferenceFeatureEndpoints,
} from './src/resolve_nightshift_model_for_request';
export type { AnalysisTarget } from './src/shared/analysis_target';
export { getDiverseSampleDocuments } from './src/shared/sampling/get_diverse_sample_documents';
export { EMPTY_TOKENS, sumTokens } from './src/shared/tokens/sum_tokens';
export {
  createQueryValidationContext,
  validateKIQueries,
  type CandidateKIQuery,
  type ExistingQuerySummary,
  type QueryAttempt,
  type QueryAttemptFailureReason,
  type QueryAttemptStatus,
  type ValidatedKIQuery,
  type QueryValidationResult,
  type QueryValidationContext,
} from './src/significant_events/queries/validate_ki_queries';
export { type SignificantEventsToolUsage } from './src/significant_events/queries/tools/tool_usage';
export { QUERY_GENERATION_EXCLUDED_FEATURE_TYPES } from './src/significant_events/queries/tools/features_tool';
export { significantEventsAgentPrompt } from './src/significant_events/queries/prompt';
export { kiVisualizationGenerationAgentPrompt } from './src/significant_events/visualizations/prompt';
export { buildKIVisualizationGenerationUserMessage } from './src/significant_events/visualizations/build_ki_visualization_generation_user_message';
export {
  validateKIVisualizations,
  DEFAULT_VISUALIZATION_VALIDATION_TIMEOUT_MS,
  type CandidateKIVisualization,
  type ValidatedKIVisualization,
  type VisualizationValidationResult,
} from './src/significant_events/visualizations/validate_ki_visualizations';
export {
  SIGNIFICANT_EVENT_TYPE_OPERATIONAL,
  SIGNIFICANT_EVENT_TYPE_CONFIGURATION,
  SIGNIFICANT_EVENT_TYPE_RESOURCE_HEALTH,
  SIGNIFICANT_EVENT_TYPE_ERROR,
  SIGNIFICANT_EVENT_TYPE_SECURITY,
  SIGNIFICANT_EVENT_TYPES,
  significantEventTypeSchema,
  type SignificantEventType,
} from './src/significant_events/queries/types';
export {
  identifyFeatures,
  toPreviouslyIdentifiedFeature,
  type IdentifyFeaturesOptions,
  type PreviouslyIdentifiedFeature,
  type ExcludedFeatureSummary,
  type IgnoredFeature,
  type SearchSimilarFeaturesArguments,
  type SimilarFeatureHit,
} from './src/significant_events/features/identify_features';
export { featuresPrompt } from './src/significant_events/features/prompt';
export { buildFeatureIdentificationUserMessage } from './src/significant_events/features/build_feature_identification_user_message';
export {
  parseFinalizedFeatures,
  type RawFinalizeFeaturesParams,
} from './src/significant_events/features/parse_finalized_features';
export {
  compactInferenceDocuments,
  MAX_INFERENCE_DOCUMENTS_BYTES,
  MAX_INFERENCE_DOCUMENT_BYTES,
  MAX_INFERENCE_DOCUMENT_FIELDS,
  MAX_INFERENCE_FIELD_NAME_LENGTH,
} from './src/significant_events/features/compact_inference_documents';
export { serializeInferenceDocuments } from './src/significant_events/features/serialize_inference_documents';
export {
  buildKIQueryGenerationUserMessage,
  MAX_EXISTING_QUERIES_FOR_CONTEXT,
} from './src/significant_events/queries/build_ki_query_generation_user_message';
export {
  createGetStreamFeaturesTool,
  createGetFeatureQueryFromToolArgs,
  resolveFeatureTypeFilters,
  toFeatureForLlmContext,
} from './src/significant_events/features/tool';
export {
  formatRawDocument,
  DEFAULT_INFERENCE_DOCUMENT_LIMITS,
  type InferenceDocument,
  type InferenceDocumentLimits,
} from './src/significant_events/features/utils/format_raw_document';
export {
  generateAllComputedFeatures,
  DEFAULT_COMPUTED_FEATURES_TIMEOUT_MS,
  type ComputedFeatureGenerationResult,
  type GenerateAllComputedFeaturesOptions,
} from './src/significant_events/features/computed';
export type { ComputedFeatureGeneratorOptions } from './src/significant_events/features/computed/types';
export { selectLogPatternsForLlm } from './src/significant_events/features/computed/log_patterns';
export { pickErrorLogFields } from './src/significant_events/features/computed/error_logs';
export {
  searchKnowledgeIndicators,
  DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE,
} from './src/significant_events/knowledge_indicators/search';
export {
  featureToKnowledgeIndicatorFeature,
  queryLinkToKnowledgeIndicatorQuery,
  visualizationLinkToKnowledgeIndicatorVisualization,
} from './src/significant_events/knowledge_indicators/mappers';
export type {
  SearchKnowledgeIndicator,
  SearchKnowledgeIndicatorsInput,
  SearchKnowledgeIndicatorsKind,
  SearchKnowledgeIndicatorsOutput,
  TopologySeedResolution,
  KnowledgeIndicator,
  KnowledgeIndicatorFeature,
  KnowledgeIndicatorQuery,
  KnowledgeIndicatorVisualization,
} from './src/significant_events/knowledge_indicators/types';
