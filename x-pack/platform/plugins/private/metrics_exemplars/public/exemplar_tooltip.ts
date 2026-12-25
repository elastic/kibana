/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  LensXYOverlayDatum,
  LensXYOverlayTooltipPoint,
  LensXYOverlayTooltipRow,
} from '@kbn/lens-common';
import { flattenObject } from '@kbn/object-utils';
import moment from 'moment';
import {
  METRIC_NAME_COLUMN,
  RESOURCE_COLUMN,
  SOURCE_COLUMN,
  SPAN_ID_COLUMN,
  TRACE_ID_COLUMN,
} from './constants';
import { getTimestamp } from './exemplar_accessors';

/** Beyond this the tooltip gets too tall to read, and the flyout shows the rest. */
const MAX_RESOURCE_FIELDS = 10;

const TIMESTAMP_LABEL = i18n.translate('xpack.metricsExemplars.tooltip.timestamp', {
  defaultMessage: 'timestamp',
});

const TRACE_ID_LABEL = i18n.translate('xpack.metricsExemplars.tooltip.traceId', {
  defaultMessage: 'traceId',
});

const SPAN_ID_LABEL = i18n.translate('xpack.metricsExemplars.tooltip.spanId', {
  defaultMessage: 'spanId',
});

const MORE_HINT = i18n.translate('xpack.metricsExemplars.tooltip.moreHint', {
  defaultMessage: 'click to see all',
});

const moreLabel = (count: number) =>
  i18n.translate('xpack.metricsExemplars.tooltip.more', {
    defaultMessage: '+{count} more',
    values: { count },
  });

const isEmptyScalar = (value: unknown): boolean =>
  value === undefined || value === null || value === '';

/** A multi-value field is empty when all its values are */
const isEmptyValue = (value: unknown): boolean =>
  Array.isArray(value) ? value.every(isEmptyScalar) : isEmptyScalar(value);

const asText = (value: unknown): string =>
  Array.isArray(value) ? value.join(', ') : String(value);

const toRow = ([label, value]: [string, unknown]): LensXYOverlayTooltipRow => ({
  label,
  value: asText(value),
});

/** The row of an optional field, or none when the exemplar does not have it. */
const rowIfPresent = (label: string, value: unknown): LensXYOverlayTooltipRow[] =>
  isEmptyValue(value) ? [] : [toRow([label, value])];

/**
 * The attributes of the resource the exemplar was recorded on, flattened to dotted keys. ES|QL returns
 * them as an object only under `exemplar_source`. The `attributes` wrapper is dropped from the labels,
 * since the tooltip has no room for a prefix every row shares.
 */
const getResourceFields = (datum: LensXYOverlayDatum): Array<[string, unknown]> =>
  Object.entries(flattenObject(datum[SOURCE_COLUMN]?.[RESOURCE_COLUMN]?.attributes ?? {})).filter(
    ([, value]) => !isEmptyValue(value)
  );

/**
 * Describes an exemplar in its own tooltip: the metric value, when it was recorded, the span it came from,
 * then the resource it was recorded on. Lens draws these rows and reads nothing out of the exemplar itself.
 */
export const getExemplarTooltipRows = (
  { datum, formattedValue }: LensXYOverlayTooltipPoint,
  dateFormat: string | undefined
): LensXYOverlayTooltipRow[] => {
  const resourceFields = getResourceFields(datum);
  const hiddenCount = resourceFields.length - MAX_RESOURCE_FIELDS;

  return [
    { label: String(datum[METRIC_NAME_COLUMN]), value: formattedValue },
    { label: TIMESTAMP_LABEL, value: moment(getTimestamp(datum)).format(dateFormat) },
    ...rowIfPresent(TRACE_ID_LABEL, datum[TRACE_ID_COLUMN]),
    ...rowIfPresent(SPAN_ID_LABEL, datum[SPAN_ID_COLUMN]),
    ...resourceFields.slice(0, MAX_RESOURCE_FIELDS).map(toRow),
    ...(hiddenCount > 0 ? [{ label: moreLabel(hiddenCount), value: MORE_HINT }] : []),
  ];
};
