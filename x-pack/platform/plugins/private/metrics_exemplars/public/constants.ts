/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const METRICS_EXEMPLARS_PLUGIN_ID = 'metricsExemplars';
export {
  EXEMPLARS_FEATURE_FLAG,
  EXEMPLARS_OVERLAY_PROVIDER_ID,
  EXEMPLARS_SOLUTION_IDS,
} from '@kbn/metrics-exemplars-common';

export const TIMESTAMP_COLUMN = '@timestamp';
export const VALUE_COLUMN = 'value';
export const TRACE_ID_COLUMN = 'trace_id';
export const SPAN_ID_COLUMN = 'span_id';
export const SOURCE_COLUMN = 'exemplar_source';
export const METRIC_NAME_COLUMN = 'metric_name';
export const RESOURCE_COLUMN = 'resource';

/**
 * Exemplar data streams ES writes to, such as `exemplars-generic.otel-default` and
 * `exemplars-generic.prometheus-default`. Read by the flyout's data view.
 */
export const EXEMPLARS_INDEX_PATTERN = 'exemplars-*.otel-*,exemplars-*.prometheus-*';
/** Shared with the trace timeline opened from the overview, so it replaces the flyout with a Back button. */
export const EXEMPLAR_FLYOUT_HISTORY_KEY = Symbol('metricsExemplarsFlyout');
export const TRACE_OVERVIEW_TAB_ID = 'metrics_exemplars_trace_overview';
/** Default doc viewer tab registered by the unifiedDocViewer plugin. */
export const TABLE_TAB_ID = 'doc_view_table';

/** Raise it to draw more exemplars, closer together on horizontal axis. */
export const SLICE_COUNT = 48;
/** Raise it to draw fewer exemplars, less apart on vertical axis. */
export const SIGMA_MULTIPLIER = 1;
