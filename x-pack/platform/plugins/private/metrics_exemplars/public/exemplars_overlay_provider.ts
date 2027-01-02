/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaExecutionContext } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { LensXYOverlayProvider } from '@kbn/lens-common';
import { EXEMPLARS_OVERLAY_PROVIDER_ID, TIMESTAMP_COLUMN, VALUE_COLUMN } from './constants';
import { getTimestamp, getValue, isDrawable } from './exemplar_accessors';
import { getExemplarTooltipRows } from './exemplar_tooltip';
import { getExemplarsQuery, isExemplarsQuery } from './exemplars_query';
import { limitExemplarDensity } from './limit_exemplar_density';
import type { Exemplar } from './types';

const OVERLAY_TITLE = i18n.translate('xpack.metricsExemplars.overlayTitle', {
  defaultMessage: 'Exemplar',
});
const REQUEST_DESCRIPTION = i18n.translate('xpack.metricsExemplars.requestDescription', {
  defaultMessage: 'This request queries Elasticsearch to fetch the exemplars drawn on the chart.',
});

/** Exemplars are drawn in Discover and on dashboards. */
const isSupportedSurface = (executionContext?: KibanaExecutionContext): boolean =>
  executionContext?.type === 'dashboard' ||
  (executionContext?.type === 'application' && executionContext.name === 'discover');

interface CreateExemplarsOverlayProviderParams {
  readonly isEnabled: () => boolean;
  readonly getDateFormat: () => string | undefined;
  readonly onExemplarClick: (exemplar: Exemplar) => void;
}

export const createExemplarsOverlayProvider = ({
  isEnabled,
  getDateFormat,
  onExemplarClick,
}: CreateExemplarsOverlayProviderParams): LensXYOverlayProvider => ({
  id: EXEMPLARS_OVERLAY_PROVIDER_ID,

  isApplicable: ({ executionContext }, { esql }) =>
    isEnabled() && isSupportedSurface(executionContext) && isExemplarsQuery(esql),

  fetchOverlay: async ({ layer, executeEsql, timeRange }) => {
    const { rows } = await executeEsql(getExemplarsQuery(layer.esql), {
      title: OVERLAY_TITLE,
      description: REQUEST_DESCRIPTION,
    });

    return {
      type: 'points',
      title: OVERLAY_TITLE,
      data: limitExemplarDensity(rows.filter(isDrawable), timeRange),
      xAccessor: getTimestamp,
      yAccessor: VALUE_COLUMN,
    };
  },

  pointInteraction: {
    onClick: ({ datum }) => {
      onExemplarClick({
        timestamp: String(datum[TIMESTAMP_COLUMN]),
        value: getValue(datum),
        fields: datum,
      });
    },

    getTooltip: (point) => getExemplarTooltipRows(point, getDateFormat()),
  },
});
