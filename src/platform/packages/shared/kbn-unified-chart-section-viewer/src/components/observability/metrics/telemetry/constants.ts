/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const METRICS_INFO_EVENT_TYPE = 'discover_metrics_info';
export const MAX_DIMENSIONS_REACHED_EVENT_TYPE = 'discover_metrics_max_dimensions_reached';
export const METRIC_AGGREGATION_CONFIG_CHANGED_EVENT_TYPE =
  'discover_metrics_aggregation_config_changed';
export const METRICS_ESQL_QUERY_FAILURE_EVENT_TYPE = 'discover_metrics_esql_query_failure';
export const METRICS_GRID_EXEMPLARS_VISIBILITY_CHANGED_EVENT_TYPE =
  'discover_metrics_grid_exemplars_visibility_changed';

/**
 * Value of the `profile` field on {@link METRICS_ESQL_QUERY_FAILURE_EVENT_TYPE}.
 * Deliberately the short profile name rather than the
 * `metrics-data-source-profile` registration ID, so the field stays stable if
 * that ID is renamed.
 */
export const METRICS_PROFILE_TELEMETRY_NAME = 'metrics';
