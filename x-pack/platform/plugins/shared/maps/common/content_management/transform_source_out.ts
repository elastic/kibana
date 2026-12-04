/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from "../constants";

/*
 * Stored source keys are snake_case or legacy camelCase. Output keys are snake_case.
 * Each key is read from its snake_case spelling first and its camelCase spelling second.
 * Stored source may also contain legacy or client-only keys (e.g. ESQL `columns` and `dataViewId`)
 * that are not in the current schema. Output only contains the keys defined in the source schema.
 */

type Stored = Record<string, any>;

const ES_SOURCE_KEYS = [
  "apply_force_refresh",
  "apply_global_query",
  "apply_global_time",
  "id",
  "index_pattern_id",
];
const ES_AGG_SOURCE_KEYS = [...ES_SOURCE_KEYS, "metrics"];
const ES_JOIN_SOURCE_KEYS = [...ES_AGG_SOURCE_KEYS, "where_query"];

const KNOWN_KEYS_BY_SOURCE_TYPE: Record<string, string[]> = {
  [SOURCE_TYPES.EMS_FILE]: ["id", "type", "tooltip_properties"],
  [SOURCE_TYPES.EMS_TMS]: [
    "id",
    "type",
    "is_auto_select",
    "light_mode_default",
  ],
  [SOURCE_TYPES.EMS_XYZ]: ["url_template", "type"],
  [SOURCE_TYPES.KIBANA_TILEMAP]: ["type"],
  [SOURCE_TYPES.WMS]: ["service_url", "layers", "styles", "type"],
  [SOURCE_TYPES.MVT_SINGLE_LAYER]: [
    "fields",
    "layer_name",
    "max_source_zoom",
    "min_source_zoom",
    "url_template",
    "tooltip_properties",
    "type",
  ],
  [SOURCE_TYPES.ES_SEARCH]: [
    ...ES_SOURCE_KEYS,
    "filter_by_map_bounds",
    "geo_field",
    "scaling_type",
    "sort_field",
    "sort_order",
    "top_hits_group_by_timeseries",
    "top_hits_split_field",
    "top_hits_size",
    "tooltip_properties",
    "type",
  ],
  [SOURCE_TYPES.ESQL]: [
    "apply_force_refresh",
    "date_field",
    "esql",
    "geo_field",
    "id",
    "narrow_by_map_bounds",
    "narrow_by_global_search",
    "narrow_by_global_time",
    "resolution",
    "type",
  ],
  [SOURCE_TYPES.ES_GEO_GRID]: [
    ...ES_AGG_SOURCE_KEYS,
    "geo_field",
    "request_type",
    "resolution",
    "type",
  ],
  [SOURCE_TYPES.ES_GEO_LINE]: [
    ...ES_AGG_SOURCE_KEYS,
    "geo_field",
    "group_by_timeseries",
    "line_simplification_size",
    "split_field",
    "sort_field",
    "type",
  ],
  [SOURCE_TYPES.ES_PEW_PEW]: [
    ...ES_AGG_SOURCE_KEYS,
    "dest_geo_field",
    "source_geo_field",
    "type",
  ],
  [SOURCE_TYPES.ES_DISTANCE_SOURCE]: [
    ...ES_JOIN_SOURCE_KEYS,
    "distance",
    "geo_field",
    "type",
  ],
  [SOURCE_TYPES.ES_TERM_SOURCE]: [
    ...ES_JOIN_SOURCE_KEYS,
    "size",
    "term",
    "type",
  ],
};

function toCamelCase(key: string) {
  return key.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase());
}

function readKey(stored: Stored, key: string) {
  return stored[key] ?? stored[toCamelCase(key)];
}

function pick(stored: Stored, keys: string[]) {
  const picked: Stored = {};
  keys.forEach((key) => {
    const value = readKey(stored, key);
    if (value !== undefined) picked[key] = value;
  });
  return picked;
}

function transformMetricOut(metric: Stored) {
  const transformed = pick(metric, [
    "field",
    "label",
    "mask",
    "percentile",
    "type",
  ]);
  if (transformed.mask && typeof transformed.mask === "object") {
    transformed.mask = pick(transformed.mask, ["operator", "value"]);
  }
  return transformed;
}

/**
 * Returns source with only the keys in the maps as-code schema, in snake_case.
 * Sources that are not owned by maps are returned as stored.
 */
export function transformSourceOut<T extends { type?: unknown }>(source: T): T {
  const type = source?.type;
  const knownKeys =
    typeof type === "string" ? KNOWN_KEYS_BY_SOURCE_TYPE[type] : undefined;
  if (!knownKeys) return source;

  const transformed = pick(source as Stored, knownKeys);
  // where_query contains Elasticsearch DSL. Contents must be returned as stored.
  if (Array.isArray(transformed.metrics)) {
    transformed.metrics = transformed.metrics.map(transformMetricOut);
  }
  if (Array.isArray(transformed.fields)) {
    transformed.fields = transformed.fields.map((field: Stored) =>
      pick(field, ["name", "type"])
    );
  }
  return transformed as T;
}
