/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isOfAggregateQueryType } from '@kbn/es-query';
import {
  extractCategorizeTokens,
  getCategorizeColumns,
  getCategorizeField,
  getSparklineColumns,
} from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import type {
  CustomGridColumnsConfiguration,
  DataGridCellValueElementProps,
} from '@kbn/unified-data-table';
import { createElement } from 'react';
import { map, shareReplay } from 'rxjs';
import { DataSourceType, isDataSourceType } from '../../../../../common/data_sources';
import type { DataSourceProfileProvider } from '../../../profiles';
import { DataSourceCategory } from '../../../profiles';
import { getComparableCategorizeColumn } from './comparison_query_eligibility';
import {
  createPatternsHistogramComparison,
  getPatternsCascadeRowHeaderConfiguration,
  getPatternsRowAdditionalLeadingControls,
  PatternComparisonSparkline,
} from './histogram_comparison';
import { createPatternChartComparison } from './pattern_chart_comparison';
import { getPatternCellRenderer } from './pattern_cell_renderer';
import type { ProfileProviderServices } from '../../profile_provider_services';
import { SparklineCellRenderer } from '../sparkline_data_source_profile/sparkline_cell_renderer';

const DOC_LIMIT = 10000;

export const createPatternsDataSourceProfileProvider = (
  services: ProfileProviderServices
): DataSourceProfileProvider<{
  patternColumns: string[];
  sparklineColumns: string[];
}> => ({
  profileId: 'patterns-data-source-profile',
  profile: {
    getColumnsConfiguration:
      (prev, { context }) =>
      (params) => {
        const previous = prev(params);
        const { columns = [], dataSource, settings } = params ?? {};
        const hasFlexiblePattern = columns.some(
          (name) =>
            context.patternColumns.includes(name) &&
            dataSource?.getColumn(name)?.type === 'string' &&
            !settings?.columns?.[name]?.width
        );
        if (!hasFlexiblePattern || dataSource?.kind !== 'esql') {
          return previous;
        }

        const configuration: CustomGridColumnsConfiguration = { ...previous };
        for (const name of columns) {
          if (
            context.patternColumns.includes(name) ||
            dataSource.getColumn(name)?.type !== 'number' ||
            settings?.columns?.[name] !== undefined
          ) {
            continue;
          }
          configuration[name] = (columnProps) => {
            const column = previous[name]?.(columnProps) ?? columnProps.column;
            return { ...column, initialWidth: column.initialWidth ?? 150 };
          };
        }
        return configuration;
      },
    getCellRenderers:
      (prev, { context, toolkit }) =>
      (params) => {
        const { rowHeight, density, isHistogramComparisonAvailable, searchContext } = params;
        const { patternColumns, sparklineColumns } = context;
        if (!patternColumns || patternColumns.length === 0) {
          return prev(params);
        }
        const patternRenderers = patternColumns.reduce(
          (acc, column) =>
            Object.assign(acc, {
              [column]: (props: DataGridCellValueElementProps) =>
                getPatternCellRenderer(
                  props.row.flattened[props.columnId],
                  props.isDetails,
                  rowHeight
                ),
            }),
          {}
        );

        const query = searchContext?.query;
        const comparisonContext = {
          query,
          esqlVariables: searchContext?.esqlVariables,
          timeFieldName: params.dataView.timeFieldName,
          dataView: params.dataView,
          isHistogramComparisonAvailable: Boolean(isHistogramComparisonAvailable),
        };
        const comparisonController =
          isHistogramComparisonAvailable &&
          isOfAggregateQueryType(query) &&
          getComparableCategorizeColumn(query.esql, comparisonContext)
            ? createPatternsHistogramComparison(toolkit, comparisonContext)
            : undefined;

        const sparklineRenderers = sparklineColumns.reduce(
          (acc, column) =>
            Object.assign(acc, {
              [column]: (props: DataGridCellValueElementProps) =>
                comparisonController
                  ? createElement(PatternComparisonSparkline, {
                      ...props,
                      services,
                      density,
                      controller: comparisonController,
                    })
                  : createElement(SparklineCellRenderer, { ...props, services, density }),
            }),
          {}
        );

        return {
          ...prev(params),
          ...patternRenderers,
          ...sparklineRenderers,
        };
      },
    getAdditionalCellActions:
      (prev, { context, toolkit }) =>
      () => {
        return [
          ...prev(),
          {
            id: 'patterns-action-view-docs-in-discover',
            getDisplayName: () =>
              i18n.translate('discover.docViews.patterns.cellAction.viewResults', {
                defaultMessage: 'View matching results',
              }),
            getIconType: () => 'productDiscover',
            isCompatible: (compatibleContext) => {
              const { query, field } = compatibleContext;
              const { patternColumns } = context;
              if (!isOfAggregateQueryType(query) || field === undefined) {
                return false;
              }
              return patternColumns.includes(field.name);
            },
            execute: async (executeContext) => {
              const index = executeContext.dataView?.getIndexPattern();
              if (
                !isOfAggregateQueryType(executeContext.query) ||
                !executeContext.value ||
                !index
              ) {
                return;
              }

              const pattern = extractCategorizeTokens(executeContext.value as string).join(' ');
              const categoryField = getCategorizeField(executeContext.query.esql)[0];

              if (!categoryField || !pattern) {
                return;
              }

              const query = {
                ...executeContext.query,
                esql: `FROM ${index}\n  | WHERE MATCH(${categoryField}, "${pattern}", {"auto_generate_synonyms_phrase_query": false, "fuzziness": 0, "operator": "AND"})\n  | LIMIT ${DOC_LIMIT}`,
              };

              if (toolkit.actions.openInNewTab) {
                await toolkit.actions.openInNewTab({
                  query,
                  timeRange: executeContext.timeRange,
                });
              } else {
                const discoverLink = services.locator.getRedirectUrl({
                  query,
                  timeRange: executeContext.timeRange,
                  hideChart: false,
                });
                window.open(discoverLink, '_blank');
              }
            },
          },
        ];
      },
    getRowAdditionalLeadingControls: getPatternsRowAdditionalLeadingControls,
    getCascadeRowHeaderConfiguration: getPatternsCascadeRowHeaderConfiguration,
    getHistogramComparison:
      (prev, { toolkit }) =>
      (params) => {
        const esql = isOfAggregateQueryType(params.query) ? params.query.esql : undefined;
        if (!getComparableCategorizeColumn(esql, params)) {
          return prev(params);
        }

        const controller = createPatternsHistogramComparison(toolkit, params);
        return {
          key$: controller.selection$.pipe(map((selection) => selection?.key)),
          getComparison$: (execute) =>
            controller.selection$.pipe(
              map((selection) =>
                selection
                  ? createPatternChartComparison(selection, execute, controller.clear)
                  : undefined
              ),
              shareReplay({ bufferSize: 1, refCount: true })
            ),
          clear: controller.clear,
          clearStaleSelection: controller.clearStaleSelection,
        };
      },
  },
  resolve: (params) => {
    if (!isDataSourceType(params.dataSource, DataSourceType.Esql)) {
      return { isMatch: false };
    }

    const query = params.query;

    if (!isOfAggregateQueryType(query)) {
      return { isMatch: false };
    }

    const patternColumns = getCategorizeColumns(query.esql);
    if (patternColumns.length === 0) {
      return { isMatch: false };
    }

    const sparklineColumns = getSparklineColumns(query.esql);

    void services.aiops?.aiopsUsage.trackRenderEsqlCategorizationResults();

    return {
      isMatch: true,
      context: {
        category: DataSourceCategory.Default,
        patternColumns,
        sparklineColumns,
      },
    };
  },
});
