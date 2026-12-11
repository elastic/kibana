/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { UnifiedHistogramChartProps } from '@kbn/unified-histogram';
import { ESQL_HISTOGRAM_RESULT_LIMIT } from '@kbn/unified-histogram';
import { appendToESQLQuery, sanitazeESQLInput } from '@kbn/esql-utils';
import { useScopedServices } from '../../../../components/scoped_services_provider';
import { useProfileAccessor } from '../../../../context_awareness';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { fetchEsql } from '../../data_fetching/fetch_esql';
import type { HistogramComparisonContext } from '../../../../context_awareness/types';
import {
  useHistogramComparisonController,
  useOptionalObservable,
} from '../layout/histogram_comparison/use_histogram_comparison_state';

const inspectorTitle = i18n.translate('discover.histogramComparison.inspectorTitle', {
  defaultMessage: 'Pattern comparison',
});

const selectedPatternLabel = i18n.translate('discover.histogramComparison.selectedPattern', {
  defaultMessage: 'Selected pattern',
});

const approximateReason = i18n.translate('discover.histogramComparison.approximateReason', {
  defaultMessage:
    'The chart counts messages that contain this pattern’s words. This can include messages grouped under other patterns, so counts may be higher than the pattern’s count.',
});

/** Connects the profile's table selection to the histogram as an approximate count series. */
export const useHistogramComparison = (
  context: HistogramComparisonContext
): UnifiedHistogramChartProps['comparison'] => {
  const { data, uiSettings } = useDiscoverServices();
  const { scopedProfilesManager } = useScopedServices();
  const publishHistogramComparison = useProfileAccessor('publishHistogramComparison');
  const controller = useHistogramComparisonController(context);
  const selection = useOptionalObservable(controller?.selection$);

  return useMemo(() => {
    if (!controller || !selection) {
      return;
    }
    return {
      key: selection.key,
      label: selectedPatternLabel,
      description: selection.label,
      approximateReason,
      onClear: () => publishHistogramComparison(() => {})(undefined),
      loadCounts: async ({ fetchParams, timeField, timeColumn, interval, signal }) => {
        const { dataSource, filters, timeRange, esqlVariables, isApproximate, requestAdapter } =
          fetchParams;
        const response = await fetchEsql({
          query: {
            esql: appendToESQLQuery(
              `${selection.documentQuery} | STATS count = COUNT(*) BY ${sanitazeESQLInput(
                timeColumn
              )} = BUCKET(${sanitazeESQLInput(timeField)}, ${interval})`,
              `| LIMIT ${ESQL_HISTOGRAM_RESULT_LIMIT}`
            ),
          },
          filters,
          timeRange,
          esqlSource: dataSource.kind === 'esql' ? dataSource : undefined,
          abortSignal: signal,
          inspectorAdapters: { requests: requestAdapter },
          data,
          uiSettings,
          scopedProfilesManager,
          esqlVariables,
          esqlApproximation: Boolean(isApproximate),
          inspectorConfig: { title: inspectorTitle, description: selection.label },
        });
        return response.records.map((record) => ({
          timestamp: record.flattened[timeColumn] as string | number,
          count: Number(record.flattened.count ?? 0),
        }));
      },
    };
  }, [controller, data, publishHistogramComparison, scopedProfilesManager, selection, uiSettings]);
};
