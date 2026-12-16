/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TODO: https://github.com/elastic/kibana/issues/110905

import type { PluginInitializer, PluginInitializerContext } from '@kbn/core/public';
import type {
  ObservabilityPublicPluginsStart,
  ObservabilityPublicPluginsSetup,
  ObservabilityPublicStart,
  ObservabilityPublicSetup,
} from './plugin';
import { Plugin } from './plugin';
export type {
  ObservabilityPublicSetup,
  ObservabilityPublicStart,
  ObservabilityPublicPluginsSetup,
  ObservabilityPublicPluginsStart,
};
export const plugin: PluginInitializer<
  ObservabilityPublicSetup,
  ObservabilityPublicStart,
  ObservabilityPublicPluginsSetup,
  ObservabilityPublicPluginsStart
> = (initializerContext: PluginInitializerContext) => {
  return new Plugin(initializerContext);
};

export type { ConfigSchema } from './plugin';

export {
  enableLegacyUptimeApp,
  syntheticsThrottlingEnabled,
  enableInspectEsQueries,
  enableComparisonByDefault,
  apmServiceGroupMaxNumberOfServices,
  apmMaxNumberOfServices,
  apmEnableTableSearchBar,
} from '../common/ui_settings_keys';
export { alertsLocatorID, uptimeOverviewLocatorID } from '../common';
export { sloDetailsLocatorID, sloEditLocatorID } from '@kbn/deeplinks-observability';
export { getCoreVitalsComponent } from './pages/overview/components/sections/ux/core_web_vitals/get_core_web_vitals_lazy';
export { ObservabilityAlertSearchBar } from './components/alert_search_bar/get_alert_search_bar_lazy';
export { DatePicker } from './pages/overview/components/date_picker';
export { NightshiftNavigationIcon } from '@kbn/observability-shared-plugin/public';
export { getAlertsNavPanel, shouldIncludeStackManagementRules } from './nav/get_alerts_nav_panel';
export { AlertingNavPromo } from './nav/alerting_nav_tour';

export type {
  Stat,
  Coordinates,
  Series,
  FetchDataParams,
  HasDataParams,
  HasDataResponse,
  UXHasDataResponse,
  SyntheticsHasDataResponse,
  APMHasDataResponse,
  InfraMetricsHasDataResponse,
  InfraLogsHasDataResponse,
  FetchData,
  HasData,
  ObservabilityFetchDataPlugins,
  DataHandler,
  FetchDataResponse,
  LogsFetchDataResponse,
  StringOrNull,
  NumberOrNull,
  MetricsFetchDataSeries,
  MetricsFetchDataResponse,
  UptimeFetchDataResponse,
  ApmFetchDataResponse,
  UxFetchDataResponse,
  UniversalProfilingDataResponse,
  ObservabilityFetchDataResponse,
  ObservabilityHasDataResponse,
  Subset,
} from './typings';
import type { TopAlert } from './typings/alerts';
export type { TopAlert };
import type { AlertDetailsAppSectionProps } from './pages/alert_details/types';
export type { AlertDetailsAppSectionProps };

export { observabilityFeatureId, observabilityAppId } from '../common';

export { useFetchDataViews } from './hooks/use_fetch_data_views';
export { useTimeBuckets } from './hooks/use_time_buckets';
export { createUseRulesLink } from './hooks/create_use_rules_link';
export { useSummaryTimeRange } from './hooks/use_summary_time_range';
export { useInvestigateAlert, useInvestigationAvailability } from './hooks/use_investigate_alert';

export { buildEsQuery } from './utils/build_es_query';

export type {
  ObservabilityRuleTypeFormatter,
  ObservabilityRuleTypeModel,
  ObservabilityRuleTypeRegistry,
} from './rules/create_observability_rule_type_registry';
export { createObservabilityRuleTypeRegistryMock } from './rules/observability_rule_type_registry_mock';

export type { EntityCentricLabAlertDetailFlyoutRenderer } from './entity_centric_lab/create_entity_centric_lab_alert_detail_flyout_renderer';
export { createEntityCentricLabAlertDetailFlyoutRenderer } from './entity_centric_lab/create_entity_centric_lab_alert_detail_flyout_renderer';
export { DatePickerContextProvider } from './context/date_picker_context/date_picker_context';

export { fromQuery, toQuery } from './utils/url';
export { getAlertSummaryTimeRange } from './utils/alert_summary_widget';
export { calculateTimeRangeBucketSize } from './pages/overview/helpers/calculate_bucket_size';
export type { render } from './utils/test_helper';

export { convertTo } from '../common/utils/formatters/duration';
export { formatAlertEvaluationValue } from './utils/format_alert_evaluation_value';
export {
  RuleFlyoutKueryBar,
  AutocompleteField,
  WithKueryAutocompletion,
} from './components/rule_kql_filter';
export { useAnnotations } from './components/annotations/use_annotations';
export { RuleConditionChart } from './components/rule_condition_chart';
export { getGroupFilters } from '../common/custom_threshold_rule/helpers/get_group';
export type { GenericAggType } from './components/rule_condition_chart/rule_condition_chart';
export { AnomalyThreshold } from './components/custom_threshold/components/anomaly_threshold';
export { Threshold } from './components/custom_threshold/components/threshold';
export { builtInComparatorsWithInclusive } from './constants/comparators';

export { ObservabilityAlertsTable } from './components/alerts_table/alerts_table_lazy';
export { AlertsTableCellValue as ObservabilityAlertsTableCellValue } from './components/alerts_table/common/cell_value';
export { AlertActions } from './components/alert_actions/alert_actions_lazy';
export type {
  GetObservabilityAlertsTableProp,
  ObservabilityAlertsTableContext,
  ObservabilityAlertsTableProps,
} from './components/alerts_table/types';

export { createObservabilityEpisodeActions } from './episode_actions/create_observability_episode_actions';
export { OBSERVABILITY_DISCOVER_LINK_RESOLVERS } from './discover_link_resolvers';
export type {
  ObservabilityEpisodeActionsCases,
  ObservabilityEpisodeActionsDeps,
} from './episode_actions/create_observability_episode_actions';
export {
  getAlertIdFromEpisode,
  INVESTIGATE_EPISODE_ACTION_ID,
} from './episode_actions/investigate_episode_action';
export { VIEW_V1_ALERT_IN_APP_ACTION_ID } from './episode_actions/view_in_app';
