/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { buildLensConfig } from './lens/build_lens_config';
export { getChartTypeSelectionPromptContent } from './lens/chart_type_guidance';
export { seriesStatisticsAgentGuidance } from './shared/series_statistics_prompt';
export { dataDiscoveryAgentGuidance } from './shared/data_discovery_prompt';
export {
  fdsDatasetDiscoveryReference,
  fdsEsqlRecipesReference,
  fdsDashboardOverridesReference,
  fdsVisualizationOverridesReference,
  fdsDashboardReferencedContent,
  fdsVisualizationReferencedContent,
} from './shared/fds_referenced_content';
export { fdsInlineDetection } from './shared/fds_override_guidance';
export { getEsqlDataSourceCarriers } from './lens/graph_lens';
export type { VisualizationConfig } from './lens/types';
export { selectDefaultTimeRange } from './time_range/select_default_time_range';
export { buildVegaConfig } from './vega';
export { generateVisualizationEsql } from './shared/generate_visualization_esql';
export {
  buildCustomContentConfig,
  type ResolveCustomContentEsqlVariables,
} from './custom_content/build_custom_content_config';
