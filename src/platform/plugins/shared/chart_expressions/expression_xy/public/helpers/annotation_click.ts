/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { snakeCase } from 'lodash';
import type { LineAnnotationEvent, RectAnnotationEvent } from '@elastic/charts';
import type { AnnotationClickDatum } from '@kbn/charts-plugin/public';
import type {
  ManualRangeEventAnnotationRow,
  PointEventAnnotationRow,
} from '@kbn/event-annotation-plugin/common';
import type { MergedAnnotation } from '../../common';

const EXTRA_FIELD_PREFIX = 'field:';
// `@elastic/charts` reports a clicked line/rect by its rendered element id,
// `[specId, ...position, index].join('__')`, not by the spec id we passed in.
const CHART_ELEMENT_ID_SEPARATOR = '__';

const isElementOfSpec = (elementId: string, specId: string): boolean =>
  elementId === specId || elementId.startsWith(`${specId}${CHART_ELEMENT_ID_SEPARATOR}`);

// ES|QL annotations key extra columns as `JSON.stringify([annotationId, columnName])`.
const toExtraName = (fieldId: string): string => {
  try {
    const parsed: unknown = JSON.parse(fieldId);
    return Array.isArray(parsed) && typeof parsed[1] === 'string' ? parsed[1] : fieldId;
  } catch {
    return fieldId;
  }
};

/** Adds the id of the layer owning each clicked annotation. Range ids carry a `:<index>` suffix. */
export const withLayerIds = (
  clicked: AnnotationClickDatum[],
  layers: Array<{ layerId: string; annotations: Array<{ id: string }> }> = []
): AnnotationClickDatum[] =>
  clicked.map((datum) => {
    const layer = layers.find(({ annotations }) =>
      annotations.some(({ id }) => datum.id === id || datum.id.startsWith(`${id}:`))
    );
    return layer ? { ...datum, layerId: layer.layerId } : datum;
  });

export const getLineAnnotationChartId = (configId: string, time: string): string =>
  snakeCase(`${configId}-${time}`);

export const toAnnotationClickDatum = (
  row: PointEventAnnotationRow | ManualRangeEventAnnotationRow,
  isGrouped?: boolean
): AnnotationClickDatum => {
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith(EXTRA_FIELD_PREFIX)) {
      extras[toExtraName(key.slice(EXTRA_FIELD_PREFIX.length))] = value;
    }
  }

  return {
    id: row.id,
    type: row.type,
    time: row.time,
    label: row.label,
    ...('icon' in row && typeof row.icon === 'string' ? { icon: row.icon } : {}),
    ...(typeof row.color === 'string' ? { color: row.color } : {}),
    ...('endTime' in row ? { endTime: row.endTime } : {}),
    ...(isGrouped ? { isGrouped: true } : {}),
    ...(Object.keys(extras).length > 0 ? { extras } : {}),
    ...(typeof row.skippedCount === 'number' ? { skippedCount: row.skippedCount } : {}),
  };
};

export const mapAnnotationClickEvents = ({
  lines,
  rects,
  groupedLineAnnotations,
  rangeAnnotations,
}: {
  lines: LineAnnotationEvent[];
  rects: RectAnnotationEvent[];
  groupedLineAnnotations: MergedAnnotation[];
  rangeAnnotations: ManualRangeEventAnnotationRow[];
}): AnnotationClickDatum[] => {
  const clicked: AnnotationClickDatum[] = [];

  for (const line of lines) {
    const grouped = groupedLineAnnotations.find((annotation) =>
      isElementOfSpec(line.id, getLineAnnotationChartId(annotation.id, annotation.time))
    );
    if (!grouped) {
      continue;
    }
    for (const row of grouped.rows) {
      clicked.push(toAnnotationClickDatum(row, grouped.isGrouped));
    }
  }

  for (const rect of rects) {
    const range = rangeAnnotations.find((annotation) => isElementOfSpec(rect.id, annotation.id));
    if (range) {
      clicked.push(toAnnotationClickDatum(range));
    }
  }

  return clicked;
};
