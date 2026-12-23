/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EsqlQuery } from '@elastic/esql';
import type { DataView } from '@kbn/data-views-plugin/common';
import { isOfAggregateQueryType } from '@kbn/es-query';
import {
  constructCascadeQuery,
  extractCategorizeTokens,
  getCategorizeDocumentSource,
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
import { getComparableCategorizeColumn } from './comparison_query_eligibility';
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

/** The pattern filter generated for a categorize row. The cascade result rewrites the source around it. */
const patternFilter = (generatedQuery: string): string | undefined => {
  const command = EsqlQuery.fromSrc(generatedQuery).ast.commands.at(-1);
  if (command?.name !== 'where') {
    return undefined;
  }
  return generatedQuery.slice(command.location.min, command.location.max + 1).trim();
};

const selectionFromState = (
  state: PatternsHistogramComparisonState,
  params: HistogramComparisonContext
): PatternSelection | undefined => {
  const esql = isOfAggregateQueryType(params.query) ? params.query.esql : undefined;
  const column = getComparableCategorizeColumn(esql, params);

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
  // Availability only hides the chart overlay. A hidden or loading chart still has the same query.
  const clearStaleSelection = (context: HistogramComparisonContext) => {
    const state = adapter.getState();
    if (state.documentQuery.length === 0) {
      return;
    }
    const currentSelection = selectionFromState(state, {
      ...context,
      isHistogramComparisonAvailable: true,
    });
    if (!currentSelection) {
      clear();
    }
  };
  const select = (candidate: PatternCandidate) => {
    const esql = isOfAggregateQueryType(params.query) ? params.query.esql : undefined;
    const column = getComparableCategorizeColumn(esql, params);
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

    const comparisonSource = getCategorizeDocumentSource(
      esql,
      params.timeFieldName
    )?.comparisonSource;
    let documentQuery: string | undefined;
    try {
      const generatedQuery = comparisonSource
        ? constructCascadeQuery({
            query: { esql },
            dataView: candidate.dataView,
            esqlVariables: params.esqlVariables,
            nodeType: 'leaf',
            nodePath: [candidate.column],
            nodePathMap: { [candidate.column]: candidate.value },
          })?.esql
        : undefined;
      const filter = generatedQuery ? patternFilter(generatedQuery) : undefined;
      documentQuery = comparisonSource && filter ? `${comparisonSource} | ${filter}` : undefined;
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
    clearStaleSelection,
  };
};

const patternValue = (value: unknown): string | undefined =>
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
      const column = getComparableCategorizeColumn(esql, params);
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
          return selected ? { ...configuration, comparison: 'selected' } : configuration;
        }

        const { label, ...action } = getCompareAction(
          controller,
          { column, value, dataView: params.dataView },
          selected
        );
        return {
          ...configuration,
          comparison: selected ? 'selected' : 'unselected',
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
      if (!params.isHistogramComparisonAvailable || !isOfAggregateQueryType(params.query)) {
        return additionalControls;
      }

      const context = {
        query: params.query,
        esqlVariables: params.esqlVariables,
        timeFieldName: params.dataView.timeFieldName,
        dataView: params.dataView,
        isHistogramComparisonAvailable: true,
      };
      const column = getComparableCategorizeColumn(params.query.esql, context);
      if (!column) {
        return additionalControls;
      }
      const controller = createPatternsHistogramComparison(toolkit, context);
      const control: RowControlColumn = {
        id: 'compareWithTotal',
        isAvailable: ({ record }) => patternValue(record.flattened[column]) !== undefined,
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
  const pattern = patternValue(value);
  const selection = useObservable(controller.selection$);
  if (!pattern) {
    return null;
  }
  const selected = selection?.column === column && selection.value === pattern;

  return (
    <Control
      data-test-subj="discoverCompareWithTotal"
      {...getCompareAction(controller, { column, value: pattern, dataView }, selected)}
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
