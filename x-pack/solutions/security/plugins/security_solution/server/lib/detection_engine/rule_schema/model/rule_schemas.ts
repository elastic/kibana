/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { SanitizedRuleConfig } from '@kbn/alerting-plugin/common';
import type {
  EQL_RULE_TYPE_ID,
  ESQL_RULE_TYPE_ID,
  INDICATOR_RULE_TYPE_ID,
  ML_RULE_TYPE_ID,
  NEW_TERMS_RULE_TYPE_ID,
  QUERY_RULE_TYPE_ID,
  SAVED_QUERY_RULE_TYPE_ID,
  SIGNALS_ID,
  THRESHOLD_RULE_TYPE_ID,
} from '@kbn/securitysolution-rules';
import * as z from '@kbn/zod/v4';
import { lazySchema } from '@kbn/zod/v4';
import type { CreateRuleData } from '@kbn/alerting-plugin/server/application/rule/methods/create';
import type { UpdateRuleData } from '@kbn/alerting-plugin/server/application/rule/methods/update';

import {
  RuleResponseAction,
  AlertsIndex,
  AlertsIndexNamespace,
  AlertSuppressionCamel,
  api_detection_engine_model_rule_schema_AnomalyThreshold as AnomalyThreshold,
  BuildingBlockType,
  ConcurrentSearches,
  DataViewId,
  EventCategoryOverride,
  api_detection_engine_model_rule_schema_HistoryWindowStart as HistoryWindowStart,
  IndexPatternArray,
  api_detection_engine_model_rule_schema_InvestigationFields as InvestigationFields,
  api_detection_engine_model_rule_schema_InvestigationGuide as InvestigationGuide,
  IsExternalRuleCustomized,
  IsRuleImmutable,
  ItemsPerSearch,
  api_detection_engine_model_rule_schema_KqlQueryLanguage as KqlQueryLanguage,
  api_detection_engine_model_rule_schema_MaxSignals as MaxSignals,
  api_detection_engine_model_rule_schema_NewTermsFields as NewTermsFields,
  api_detection_engine_model_rule_schema_RelatedIntegrationArray as RelatedIntegrationArray,
  api_detection_engine_model_rule_schema_RequiredFieldArray as RequiredFieldArray,
  api_detection_engine_model_rule_schema_RiskScore as RiskScore,
  api_detection_engine_model_rule_schema_RiskScoreMapping as RiskScoreMapping,
  RuleAuthorArray,
  api_detection_engine_model_rule_schema_RuleDescription as RuleDescription,
  RuleExceptionList,
  api_detection_engine_model_rule_schema_RuleFalsePositiveArray as RuleFalsePositiveArray,
  RuleFilterArray,
  RuleIntervalFrom,
  RuleIntervalTo,
  RuleLicense,
  RuleMetadata,
  RuleNameOverride,
  api_detection_engine_model_rule_schema_RuleQuery as RuleQuery,
  api_detection_engine_model_rule_schema_RuleReferenceArray as RuleReferenceArray,
  api_detection_engine_model_rule_schema_RuleSignatureId as RuleSignatureId,
  api_detection_engine_model_rule_schema_RuleVersion as RuleVersion,
  api_detection_engine_model_rule_schema_SavedQueryId as SavedQueryId,
  api_detection_engine_model_rule_schema_SetupGuide as SetupGuide,
  api_detection_engine_model_rule_schema_Severity as Severity,
  api_detection_engine_model_rule_schema_SeverityMapping as SeverityMapping,
  api_detection_engine_model_rule_schema_ThreatArray as ThreatArray,
  api_detection_engine_model_rule_schema_ThreatIndex as ThreatIndex,
  api_detection_engine_model_rule_schema_ThreatIndicatorPath as ThreatIndicatorPath,
  api_detection_engine_model_rule_schema_ThreatMapping as ThreatMapping,
  ThreatQuery,
  api_detection_engine_model_rule_schema_ThresholdAlertSuppression as ThresholdAlertSuppression,
  ThresholdNormalized,
  TiebreakerField,
  TimelineTemplateId,
  TimelineTemplateTitle,
  TimestampField,
  TimestampOverride,
  TimestampOverrideFallbackDisabled,
} from '@kbn/security-solution-detection-common';
import type { SERVER_APP_ID } from '../../../../../common/constants';
import { DEFAULT_MAX_SIGNALS } from '../../../../../common/constants';

// 8.10.x is mapped as an array of strings
export type LegacyInvestigationFields = z.infer<typeof LegacyInvestigationFields>;
export const LegacyInvestigationFields = lazySchema(() => z.array(z.string()));

/*
 * In ESS 8.10.x "investigation_fields" are mapped as string[].
 * For 8.11+ logic is added on read in our endpoints to migrate
 * the data over to it's intended type of { field_names: string[] }.
 * The SO rule type will continue to support both types until we deprecate,
 * but APIs will only support intended object format.
 * See PR 169061
 */
export type InvestigationFieldsCombined = z.infer<typeof InvestigationFieldsCombined>;
export const InvestigationFieldsCombined = lazySchema(() =>
  z.union([InvestigationFields, LegacyInvestigationFields])
);

export type ExternalRuleSourceCamelCased = z.infer<typeof ExternalRuleSourceCamelCased>;
export const ExternalRuleSourceCamelCased = lazySchema(() =>
  z.object({
    type: z.literal('external'),
    isCustomized: IsExternalRuleCustomized,
    customizedFields: z
      .array(
        z.object({
          fieldName: z.string(),
        })
      )
      .optional(),
    hasBaseVersion: z.boolean().optional(),
  })
);

export type InternalRuleSourceCamelCased = z.infer<typeof InternalRuleSourceCamelCased>;
export const InternalRuleSourceCamelCased = lazySchema(() =>
  z.object({
    type: z.literal('internal'),
  })
);

/**
 * This is the same type as RuleSource, but with the keys in camelCase. Intended
 * for internal use only (not for API responses).
 */
export type RuleSourceCamelCased = z.infer<typeof RuleSourceCamelCased>;
export const RuleSourceCamelCased = lazySchema(() =>
  z.discriminatedUnion('type', [ExternalRuleSourceCamelCased, InternalRuleSourceCamelCased])
);

// Conversion to an interface has to be disabled for the entire file; otherwise,
// the resulting union would not be assignable to Alerting's RuleParams due to a
// TypeScript bug: https://github.com/microsoft/TypeScript/issues/15300

export type BaseRuleParams = z.infer<typeof BaseRuleParams>;
export const BaseRuleParams = lazySchema(() =>
  z.object({
    author: RuleAuthorArray,
    buildingBlockType: BuildingBlockType.optional(),
    description: RuleDescription,
    namespace: AlertsIndexNamespace.optional(),
    note: InvestigationGuide.optional(),
    falsePositives: RuleFalsePositiveArray,
    from: RuleIntervalFrom,
    ruleId: RuleSignatureId,
    investigationFields: InvestigationFieldsCombined.optional(),
    immutable: IsRuleImmutable,
    ruleSource: RuleSourceCamelCased.optional(),
    license: RuleLicense.optional(),
    outputIndex: AlertsIndex,
    timelineId: TimelineTemplateId.optional(),
    timelineTitle: TimelineTemplateTitle.optional(),
    meta: RuleMetadata.optional(),
    maxSignals: MaxSignals.default(DEFAULT_MAX_SIGNALS),
    riskScore: RiskScore,
    riskScoreMapping: RiskScoreMapping,
    ruleNameOverride: RuleNameOverride.optional(),
    severity: Severity,
    severityMapping: SeverityMapping,
    timestampOverride: TimestampOverride.optional(),
    timestampOverrideFallbackDisabled: TimestampOverrideFallbackDisabled.optional(),
    threat: ThreatArray,
    to: RuleIntervalTo,
    references: RuleReferenceArray,
    version: RuleVersion,
    exceptionsList: RuleExceptionList.array(),
    relatedIntegrations: RelatedIntegrationArray.optional(),
    requiredFields: RequiredFieldArray.optional(),
    setup: SetupGuide.optional(),
    responseActions: z.array(RuleResponseAction).optional(),
  })
);

export type EqlSpecificRuleParams = z.infer<typeof EqlSpecificRuleParams>;
export const EqlSpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('eql'),
    language: z.literal('eql'),
    index: IndexPatternArray.optional(),
    dataViewId: DataViewId.optional(),
    query: RuleQuery,
    filters: RuleFilterArray.optional(),
    eventCategoryOverride: EventCategoryOverride.optional(),
    timestampField: TimestampField.optional(),
    tiebreakerField: TiebreakerField.optional(),
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type EqlRuleParams = BaseRuleParams & EqlSpecificRuleParams;
export const EqlRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, EqlSpecificRuleParams)
);

export type EsqlSpecificRuleParams = z.infer<typeof EsqlSpecificRuleParams>;
export const EsqlSpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('esql'),
    language: z.literal('esql'),
    query: RuleQuery,
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type EsqlRuleParams = BaseRuleParams & EsqlSpecificRuleParams;
export const EsqlRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, EsqlSpecificRuleParams)
);

export type ThreatSpecificRuleParams = z.infer<typeof ThreatSpecificRuleParams>;
export const ThreatSpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('threat_match'),
    language: KqlQueryLanguage,
    index: IndexPatternArray.optional(),
    query: RuleQuery,
    filters: RuleFilterArray.optional(),
    savedId: SavedQueryId.optional(),
    threatFilters: RuleFilterArray.optional(),
    threatQuery: ThreatQuery,
    threatMapping: ThreatMapping,
    threatLanguage: KqlQueryLanguage.optional(),
    threatIndex: ThreatIndex,
    threatIndicatorPath: ThreatIndicatorPath.optional(),
    concurrentSearches: ConcurrentSearches.optional(),
    itemsPerSearch: ItemsPerSearch.optional(),
    dataViewId: DataViewId.optional(),
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type ThreatRuleParams = BaseRuleParams & ThreatSpecificRuleParams;
export const ThreatRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, ThreatSpecificRuleParams)
);

export type QuerySpecificRuleParams = z.infer<typeof QuerySpecificRuleParams>;
export const QuerySpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('query'),
    language: KqlQueryLanguage,
    index: IndexPatternArray.optional(),
    query: RuleQuery,
    filters: RuleFilterArray.optional(),
    savedId: SavedQueryId.optional(),
    dataViewId: DataViewId.optional(),
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type QueryRuleParams = BaseRuleParams & QuerySpecificRuleParams;
export const QueryRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, QuerySpecificRuleParams)
);

export type SavedQuerySpecificRuleParams = z.infer<typeof SavedQuerySpecificRuleParams>;
export const SavedQuerySpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('saved_query'),
    language: KqlQueryLanguage,
    index: IndexPatternArray.optional(),
    dataViewId: DataViewId.optional(),
    query: RuleQuery.optional(),
    filters: RuleFilterArray.optional(),
    savedId: SavedQueryId,
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type SavedQueryRuleParams = BaseRuleParams & SavedQuerySpecificRuleParams;
export const SavedQueryRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, SavedQuerySpecificRuleParams)
);

export type UnifiedQueryRuleParams = z.infer<typeof UnifiedQueryRuleParams>;
export const UnifiedQueryRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, z.union([QuerySpecificRuleParams, SavedQuerySpecificRuleParams]))
);

export type ThresholdSpecificRuleParams = z.infer<typeof ThresholdSpecificRuleParams>;
export const ThresholdSpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('threshold'),
    language: KqlQueryLanguage,
    index: IndexPatternArray.optional(),
    query: RuleQuery,
    filters: RuleFilterArray.optional(),
    savedId: SavedQueryId.optional(),
    threshold: ThresholdNormalized,
    dataViewId: DataViewId.optional(),
    alertSuppression: ThresholdAlertSuppression.optional(),
  })
);

export type ThresholdRuleParams = BaseRuleParams & ThresholdSpecificRuleParams;
export const ThresholdRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, ThresholdSpecificRuleParams)
);

export type MachineLearningSpecificRuleParams = z.infer<typeof MachineLearningSpecificRuleParams>;
export const MachineLearningSpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('machine_learning'),
    anomalyThreshold: AnomalyThreshold,
    machineLearningJobId: z.array(z.string()),
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type MachineLearningRuleParams = BaseRuleParams & MachineLearningSpecificRuleParams;
export const MachineLearningRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, MachineLearningSpecificRuleParams)
);

export type NewTermsSpecificRuleParams = z.infer<typeof NewTermsSpecificRuleParams>;
export const NewTermsSpecificRuleParams = lazySchema(() =>
  z.object({
    type: z.literal('new_terms'),
    query: RuleQuery,
    newTermsFields: NewTermsFields,
    historyWindowStart: HistoryWindowStart,
    index: IndexPatternArray.optional(),
    filters: RuleFilterArray.optional(),
    language: KqlQueryLanguage,
    dataViewId: DataViewId.optional(),
    alertSuppression: AlertSuppressionCamel.optional(),
  })
);

export type NewTermsRuleParams = BaseRuleParams & NewTermsSpecificRuleParams;
export const NewTermsRuleParams = lazySchema(() =>
  z.intersection(BaseRuleParams, NewTermsSpecificRuleParams)
);

export type TypeSpecificRuleParams = z.infer<typeof TypeSpecificRuleParams>;
export const TypeSpecificRuleParams = lazySchema(() =>
  z.union([
    EqlSpecificRuleParams,
    EsqlSpecificRuleParams,
    ThreatSpecificRuleParams,
    QuerySpecificRuleParams,
    SavedQuerySpecificRuleParams,
    ThresholdSpecificRuleParams,
    MachineLearningSpecificRuleParams,
    NewTermsSpecificRuleParams,
  ])
);

export type RuleParams = z.infer<typeof RuleParams>;
export const RuleParams = lazySchema(() =>
  z.union([
    EqlRuleParams,
    EsqlRuleParams,
    ThreatRuleParams,
    QueryRuleParams,
    SavedQueryRuleParams,
    ThresholdRuleParams,
    MachineLearningRuleParams,
    NewTermsRuleParams,
  ])
);

export interface CompleteRule<T extends RuleParams> {
  alertId: string;
  ruleParams: T;
  ruleConfig: SanitizedRuleConfig;
}

export type AllRuleTypes =
  | typeof SIGNALS_ID
  | typeof EQL_RULE_TYPE_ID
  | typeof ESQL_RULE_TYPE_ID
  | typeof INDICATOR_RULE_TYPE_ID
  | typeof ML_RULE_TYPE_ID
  | typeof QUERY_RULE_TYPE_ID
  | typeof SAVED_QUERY_RULE_TYPE_ID
  | typeof THRESHOLD_RULE_TYPE_ID
  | typeof NEW_TERMS_RULE_TYPE_ID;

export type InternalRuleCreate = CreateRuleData<RuleParams> & {
  consumer: typeof SERVER_APP_ID;
};

export type InternalRuleUpdate = UpdateRuleData<RuleParams>;
