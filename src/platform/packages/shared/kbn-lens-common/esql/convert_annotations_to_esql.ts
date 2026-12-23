/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import { esql } from '@elastic/esql';
import type { Filter, Query } from '@kbn/es-query';
import { convertQueryToESQLExpression, sanitazeESQLInput } from '@kbn/esql-utils';
import {
  isQueryAnnotationConfig,
  type EsqlEventAnnotationConfig,
  type EventAnnotationConfig,
  type QueryPointEventAnnotationConfig,
} from '@kbn/event-annotation-common';
import type { IndexPattern, IndexPatternMap } from '../types';
import { LENS_LAYER_TYPES } from '../visualizations/constants';
import {
  getPanelQueryCondition,
  type PanelConditionFailureReason,
  type PanelFilterDataViewFields,
} from './panel_query_condition';
import { isDataViewOnlyField, queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

// Matches the implicit ES|QL default; explicit so the cap is visible and editable after conversion
export const CONVERTED_ANNOTATION_QUERY_LIMIT = 1000;

// Explicit allowlist: a field added to the annotation types must be opted in here, so query-only
// fields never leak into persisted ES|QL annotations.
const SHARED_ANNOTATION_FIELDS = [
  'id',
  'key',
  'label',
  'color',
  'isHidden',
  'icon',
  'lineStyle',
  'lineWidth',
  'textVisibility',
] as const satisfies ReadonlyArray<keyof QueryPointEventAnnotationConfig>;

interface AnnotationLayerShape {
  layerType?: string;
  indexPatternId?: string;
  ignoreGlobalFilters?: boolean;
  annotations?: EventAnnotationConfig[];
}

export type AnnotationConversionFailureReason =
  | 'data_view_not_found'
  | 'time_field_not_found'
  | 'filter_not_convertible'
  | 'data_view_only_field_not_supported'
  | PanelConditionFailureReason;

/** The chart's query and filter pills, which a layer that uses global filters applies to its annotations. */
export interface AnnotationPanelScope {
  panelQuery?: Query;
  panelFilters?: Filter[];
  /** The fields of the full data views by id, which the pills need to tell text fields apart. */
  dataViewFields?: Record<string, PanelFilterDataViewFields | undefined>;
}

export type QueryAnnotationsConversionResult =
  | { ok: true; state: unknown }
  | { ok: false; reason: AnnotationConversionFailureReason };

type LayerConversionResult =
  | { ok: true; layer: unknown }
  | { ok: false; reason: AnnotationConversionFailureReason };

type AnnotationConversionResult =
  | { ok: true; annotation: EsqlEventAnnotationConfig }
  | { ok: false; reason: AnnotationConversionFailureReason };

/**
 * Converts DSL query annotations to ES|QL annotations that query the same index pattern.
 * A layer that uses global filters also gets the panel query and filter pills, which the conversion
 * clears from the chart. Fails with a reason when a layer cannot be converted without changing what
 * it shows.
 *
 * The visualization state is probed structurally because ES|QL conversion is
 * visualization-agnostic.
 */
export const convertQueryAnnotationsToEsql = (
  visualizationState: unknown,
  indexPatterns: IndexPatternMap,
  panelScope: AnnotationPanelScope = {}
): QueryAnnotationsConversionResult => {
  const layers = (visualizationState as { layers?: unknown })?.layers;
  if (!Array.isArray(layers)) {
    return { ok: true, state: visualizationState };
  }

  const convertedLayers: unknown[] = [];
  for (const layer of layers as AnnotationLayerShape[]) {
    const result = convertAnnotationLayer(layer, indexPatterns, panelScope);
    if (!result.ok) {
      return result;
    }
    convertedLayers.push(result.layer);
  }
  return { ok: true, state: { ...(visualizationState as object), layers: convertedLayers } };
};

const convertAnnotationLayer = (
  layer: AnnotationLayerShape,
  indexPatterns: IndexPatternMap,
  { panelQuery, panelFilters, dataViewFields }: AnnotationPanelScope
): LayerConversionResult => {
  if (layer?.layerType !== LENS_LAYER_TYPES.ANNOTATIONS) {
    return { ok: true, layer };
  }

  const annotations: EventAnnotationConfig[] = [];
  let hasQueryAnnotation = false;
  let panelCondition: string | undefined;
  for (const annotation of layer.annotations ?? []) {
    if (!isQueryAnnotationConfig(annotation)) {
      annotations.push(annotation);
      continue;
    }
    const indexPattern = layer.indexPatternId ? indexPatterns[layer.indexPatternId] : undefined;
    if (!indexPattern) {
      return { ok: false, reason: 'data_view_not_found' };
    }
    if (!hasQueryAnnotation) {
      // Resolved against the data view of the annotation layer, which can differ from the data layers
      const panelResult = getPanelQueryCondition({
        panelQuery,
        panelFilters,
        indexPattern,
        dataViewFields: layer.indexPatternId ? dataViewFields?.[layer.indexPatternId] : undefined,
        ignoreGlobalFilters: layer.ignoreGlobalFilters,
      });
      if (!panelResult.success) {
        return { ok: false, reason: panelResult.reason };
      }
      panelCondition = panelResult.condition;
    }
    hasQueryAnnotation = true;
    const converted = toEsqlAnnotation(annotation, indexPattern, panelCondition);
    if (!converted.ok) {
      return converted;
    }
    annotations.push(converted.annotation);
  }
  return { ok: true, layer: hasQueryAnnotation ? { ...layer, annotations } : layer };
};

const toEsqlAnnotation = (
  annotation: QueryPointEventAnnotationConfig,
  indexPattern: IndexPattern,
  panelCondition: string | undefined
): AnnotationConversionResult => {
  const timeField = annotation.timeField || indexPattern.timeFieldName;
  if (!timeField) {
    return { ok: false, reason: 'time_field_not_found' };
  }
  // The filter is unset until a newly switched query annotation receives its first query
  const condition = convertQueryToESQLExpression(annotation.filter);
  if (annotation.filter?.query && !condition) {
    return { ok: false, reason: 'filter_not_convertible' };
  }
  if (queryUsesDataViewOnlyField(annotation.filter, indexPattern)) {
    return { ok: false, reason: 'data_view_only_field_not_supported' };
  }
  const textField = annotation.textVisibility ? annotation.textField : undefined;
  const keptFields = [
    ...new Set([timeField, ...(textField ? [textField] : []), ...(annotation.extraFields ?? [])]),
  ];
  if (keptFields.some((fieldName) => isDataViewOnlyField(indexPattern, fieldName))) {
    return { ok: false, reason: 'data_view_only_field_not_supported' };
  }
  const query = [
    // Same source escaping as the data-layer conversion in generate_esql_query.ts
    `FROM ${esql.src(indexPattern.title)}`,
    // Separate commands, so the conditions cannot change each other's precedence
    ...(panelCondition ? [`WHERE ${panelCondition}`] : []),
    ...(condition ? [`WHERE ${condition}`] : []),
    `KEEP ${keptFields.map((field) => sanitazeESQLInput(field)).join(', ')}`,
    // Newest events win when the limit truncates the result, instead of an arbitrary subset
    `SORT ${sanitazeESQLInput(timeField)} DESC`,
    `LIMIT ${CONVERTED_ANNOTATION_QUERY_LIMIT}`,
  ].join(' | ');

  return {
    ok: true,
    annotation: {
      ...pick(annotation, SHARED_ANNOTATION_FIELDS),
      type: 'esql',
      query: { esql: query },
      timeField,
      timeColumn: timeField,
      ...(textField ? { textColumn: textField } : {}),
      ...(annotation.extraFields?.length ? { extraColumns: annotation.extraFields } : {}),
    },
  };
};
