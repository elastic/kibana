/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataView } from '@kbn/data-views-plugin/common';
import { isOfAggregateQueryType } from '@kbn/es-query';
import {
  constructCascadeQuery,
  extractCategorizeTokens,
  getESQLStatsQueryMeta,
  GROUP_NOT_SET_VALUE,
} from '@kbn/esql-utils';
import type { RowControlColumn } from '@kbn/discover-utils';
import React from 'react';
import type { ComponentProps } from 'react';
import { distinctUntilChanged, map, shareReplay } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import {
  PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS,
  PATTERNS_HISTOGRAM_COMPARISON_STATE_DEF,
  type PatternsHistogramComparisonState,
} from '../../../../../common/context_awareness';
import type { ContextAwarenessToolkit } from '../../../toolkit';
import type { HistogramComparisonContext, RowControlsExtensionParams } from '../../../types';
import type { DataSourceProfileProvider } from '../../../profiles';
import { SparklineCellRenderer } from '../sparkline_data_source_profile/sparkline_cell_renderer';
import {
  compareWithTotalLabel,
  compareWithTotalTooltip,
  stopComparingWithTotalLabel,
  stopComparingWithTotalTooltip,
} from './histogram_comparison_strings';

export interface PatternSelection {
  key: string;
  label: string;
  column: string;
  value: string;
  documentQuery: string;
}

interface PatternCandidate {
  column: string;
  value: string;
  dataView: DataView;
}

type PatternController = ReturnType<typeof createPatternsHistogramComparison>;

const variablesFingerprint = (variables: HistogramComparisonContext['esqlVariables']): string =>
  JSON.stringify(variables ?? []);

const selectionKey = (column: string, value: string, query: string, variables: string) =>
  JSON.stringify([column, value, query, variables]);

export const getComparableCategorizeColumn = (esql: string | undefined): string | undefined => {
  if (!esql) {
    return undefined;
  }

  const { groupByFields } = getESQLStatsQueryMeta(esql);
  if (groupByFields.length !== 1 || groupByFields[0].type !== 'categorize') {
    return undefined;
  }

  return groupByFields[0].field;
};

const selectionFromState = (
  state: PatternsHistogramComparisonState,
  params: HistogramComparisonContext
): PatternSelection | undefined => {
  const esql = isOfAggregateQueryType(params.query) ? params.query.esql : undefined;
  const column = getComparableCategorizeColumn(esql);

  if (
    !params.isHistogramComparisonAvailable ||
    !column ||
    !esql ||
    state.column !== column ||
    state.sourceQuery !== esql ||
    state.sourceVariables !== variablesFingerprint(params.esqlVariables) ||
    state.documentQuery.length === 0
  ) {
    return undefined;
  }

  const words = extractCategorizeTokens(state.value).join(' ');
  return {
    key: selectionKey(state.column, state.value, state.sourceQuery, state.sourceVariables),
    label: words.length > 0 ? words : state.value,
    column: state.column,
    value: state.value,
    documentQuery: state.documentQuery,
  };
};

export const createPatternsHistogramComparison = (
  toolkit: ContextAwarenessToolkit,
  params: HistogramComparisonContext
) => {
  const adapter = toolkit.getStateAdapter(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEF);
  const clear = () => adapter.setState(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS);
  const select = (candidate: PatternCandidate) => {
    const esql = isOfAggregateQueryType(params.query) ? params.query.esql : undefined;
    const column = getComparableCategorizeColumn(esql);
    if (!column || !esql || column !== candidate.column) {
      return;
    }

    const sourceVariables = variablesFingerprint(params.esqlVariables);
    const current = adapter.getState();
    if (
      current.column === candidate.column &&
      current.value === candidate.value &&
      current.sourceQuery === esql &&
      current.sourceVariables === sourceVariables
    ) {
      return;
    }

    if (!candidate.value) {
      clear();
      return;
    }

    let documentQuery: string | undefined;
    try {
      documentQuery = constructCascadeQuery({
        query: { esql },
        dataView: candidate.dataView,
        esqlVariables: params.esqlVariables,
        nodeType: 'leaf',
        nodePath: [candidate.column],
        nodePathMap: { [candidate.column]: candidate.value },
        matchCategorizeTokenOrder: true,
      })?.esql;
    } catch {
      clear();
      return;
    }

    if (!documentQuery) {
      clear();
      return;
    }

    adapter.setState({
      column: candidate.column,
      value: candidate.value,
      documentQuery,
      sourceQuery: esql,
      sourceVariables,
    });
  };

  return {
    selection$: adapter.getState$().pipe(
      map((state) => selectionFromState(state, params)),
      distinctUntilChanged((previous, current) => previous?.key === current?.key),
      shareReplay({ bufferSize: 1, refCount: true })
    ),
    select,
    clear,
  };
};

const formatPatternLabel = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const getCompareAction = (
  controller: PatternController,
  candidate: PatternCandidate,
  selected: boolean
) => ({
  iconType: selected ? 'eyeSlash' : 'eye',
  label: selected ? stopComparingWithTotalLabel : compareWithTotalLabel,
  tooltipContent: selected ? stopComparingWithTotalTooltip : compareWithTotalTooltip,
  onClick: () => (selected ? controller.clear() : controller.select(candidate)),
});

export const getPatternsCascadeRowHeaderConfiguration: DataSourceProfileProvider['profile']['getCascadeRowHeaderConfiguration'] =
    (prev, { toolkit }) =>
    (params) => {
      const previous = prev(params);
      if (!params.isHistogramComparisonAvailable || !isOfAggregateQueryType(params.query)) {
        return previous;
      }

      const { esql } = params.query;
      const column = getComparableCategorizeColumn(esql);
      if (!column) {
        return previous;
      }

      const variables = variablesFingerprint(params.esqlVariables);
      const controller = createPatternsHistogramComparison(toolkit, params);
      return (row) => {
        const configuration = previous?.(row) ?? {};
        const { value, comparisonKey, isMobile } = row;
        if (row.column !== column || !value || value === GROUP_NOT_SET_VALUE) {
          return configuration;
        }

        const selected =
          comparisonKey !== undefined &&
          comparisonKey === selectionKey(column, value, esql, variables);
        if (isMobile) {
          return selected ? { ...configuration, sparklineComparison: 'selected' } : configuration;
        }

        const { label, ...action } = getCompareAction(
          controller,
          { column, value, dataView: params.dataView },
          selected
        );
        return {
          ...configuration,
          sparklineComparison: selected ? 'selected' : 'unselected',
          additionalActions: [
            ...(configuration.additionalActions ?? []),
            {
              ...action,
              'aria-label': label,
              'data-test-subj': `${row.id}-dscCascadeRowCompareWithTotalButton`,
            },
          ],
        };
      };
    };

export const getPatternsRowAdditionalLeadingControls: DataSourceProfileProvider['profile']['getRowAdditionalLeadingControls'] =
    (prev, { toolkit }) =>
    (params: RowControlsExtensionParams) => {
      const additionalControls = prev(params) || [];
      const esql = isOfAggregateQueryType(params.query) ? params.query.esql : undefined;
      const column = getComparableCategorizeColumn(esql);
      if (
        !params.histogramComparisonEnabled ||
        !column ||
        !params.query ||
        !isOfAggregateQueryType(params.query)
      ) {
        return additionalControls;
      }

      const controller = createPatternsHistogramComparison(toolkit, {
        query: params.query,
        esqlVariables: params.esqlVariables,
        isHistogramComparisonAvailable: true,
      });
      const control: RowControlColumn = {
        id: 'compareWithTotal',
        isAvailable: ({ record }) => formatPatternLabel(record.flattened[column]) !== undefined,
        render: (Control, { record }) => (
          <CompareWithTotalControl
            Control={Control}
            column={column}
            value={record.flattened[column]}
            dataView={params.dataView}
            controller={controller}
          />
        ),
      };

      return [...additionalControls, control];
    };

const CompareWithTotalControl = ({
  Control,
  column,
  value,
  dataView,
  controller,
}: {
  Control: Parameters<RowControlColumn['render']>[0];
  column: string;
  value: unknown;
  dataView: DataView;
  controller: PatternController;
}) => {
  const label = formatPatternLabel(value);
  const selection = useObservable(controller.selection$);
  if (!label) {
    return null;
  }
  const selected = selection?.column === column && selection.value === label;

  return (
    <Control
      data-test-subj="discoverCompareWithTotal"
      {...getCompareAction(controller, { column, value: label, dataView }, selected)}
      color={selected ? 'primary' : 'text'}
    />
  );
};

export const PatternComparisonSparkline = ({
  controller,
  row,
  ...props
}: Omit<ComponentProps<typeof SparklineCellRenderer>, 'comparison'> & {
  controller: PatternController;
}) => {
  const selection = useObservable(controller.selection$);
  const selected = selection !== undefined && row.flattened[selection.column] === selection.value;

  return (
    <SparklineCellRenderer {...props} row={row} comparison={selected ? 'selected' : 'unselected'} />
  );
};
