/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaExecutionContext } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { LensXYOverlayDatum, LensXYOverlayProvider } from '@kbn/lens-common';
import { EXEMPLARS_OVERLAY_PROVIDER_ID, TIMESTAMP_COLUMN, VALUE_COLUMN } from './constants';
import { getExemplarsQuery, isExemplarsQuery } from './exemplars_query';
import type { Exemplar } from './types';

const OVERLAY_TITLE = i18n.translate('xpack.metricsExemplars.overlayTitle', {
  defaultMessage: 'Exemplars',
});
const REQUEST_DESCRIPTION = i18n.translate('xpack.metricsExemplars.requestDescription', {
  defaultMessage: 'This request queries Elasticsearch to fetch the exemplars drawn on the chart.',
});

const isDrawable = (row: LensXYOverlayDatum): boolean =>
  !Number.isNaN(Date.parse(row[TIMESTAMP_COLUMN])) && !Number.isNaN(Number(row[VALUE_COLUMN]));

/** Exemplars are drawn in Discover and on dashboards. */
const isSupportedSurface = (executionContext?: KibanaExecutionContext): boolean =>
  executionContext?.type === 'dashboard' ||
  (executionContext?.type === 'application' && executionContext.name === 'discover');

interface CreateExemplarsOverlayProviderParams {
  readonly isEnabled: () => boolean;
  readonly onExemplarClick: (exemplar: Exemplar) => void;
}

export const createExemplarsOverlayProvider = ({
  isEnabled,
  onExemplarClick,
}: CreateExemplarsOverlayProviderParams): LensXYOverlayProvider => ({
  id: EXEMPLARS_OVERLAY_PROVIDER_ID,

  // Exemplars come from the layer's own ES|QL query, so data view layers never apply.
  isApplicable: ({ executionContext }, layer) =>
    layer.type === 'esql' &&
    isEnabled() &&
    isSupportedSurface(executionContext) &&
    isExemplarsQuery(layer.esql),

  fetchOverlay: async ({ layer, executeEsql }) => {
    if (layer.type !== 'esql') {
      return undefined;
    }
    const { rows } = await executeEsql(getExemplarsQuery(layer.esql), {
      title: OVERLAY_TITLE,
      description: REQUEST_DESCRIPTION,
    });

    return {
      type: 'points',
      title: OVERLAY_TITLE,
      data: rows.filter(isDrawable),
      // ES|QL returns dates as ISO strings, while time charts expect milliseconds.
      xAccessor: (row) => Date.parse(row[TIMESTAMP_COLUMN]),
      yAccessor: VALUE_COLUMN,
    };
  },

  onPointClick: ({ datum }) => {
    onExemplarClick({
      timestamp: String(datum[TIMESTAMP_COLUMN]),
      value: Number(datum[VALUE_COLUMN]),
      fields: datum,
    });
  },
});
