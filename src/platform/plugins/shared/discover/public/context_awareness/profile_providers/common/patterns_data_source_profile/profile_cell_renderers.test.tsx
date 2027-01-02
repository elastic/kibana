/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { DataGridCellValueElementProps } from '@kbn/unified-data-table';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import {
  PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS,
  type PatternsHistogramComparisonState,
} from '../../../../../common/context_awareness';
import type { ContextAwarenessToolkit } from '../../../toolkit';
import type { ProfileProviderServices } from '../../profile_provider_services';
import type { CellRenderersExtensionParams } from '../../../types';
import { createPatternsHistogramComparison } from './histogram_comparison';
import { createPatternsDataSourceProfileProvider } from './profile';

jest.mock('../sparkline_data_source_profile/sparkline_cell_renderer', () => ({
  SparklineCellRenderer: ({ comparison }: { comparison?: string }) => (
    <div data-test-subj="patternSparkline" data-comparison={comparison ?? 'none'} />
  ),
}));

const services = { charts: {} } as ProfileProviderServices;
const dataView = createStubDataView({ spec: {} });
const query = { esql: 'FROM logs | STATS count = COUNT(*) BY Pattern = CATEGORIZE(message)' };

const createToolkit = (): ContextAwarenessToolkit => {
  const state$ = new BehaviorSubject<PatternsHistogramComparisonState>(
    PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS
  );
  return {
    getStateAdapter: () => ({
      getState: () => state$.getValue(),
      getState$: () => state$,
      setState: (state: PatternsHistogramComparisonState) => state$.next(state),
    }),
  } as unknown as ContextAwarenessToolkit;
};

const cellProps = (pattern: string): DataGridCellValueElementProps =>
  ({
    row: { flattened: { Pattern: pattern } },
    columnId: 'Sparkline',
  }) as unknown as DataGridCellValueElementProps;

const getSparklineRenderer = (
  toolkit: ContextAwarenessToolkit,
  params: Partial<CellRenderersExtensionParams>
) => {
  const provider = createPatternsDataSourceProfileProvider(services);
  const getCellRenderers = provider.profile.getCellRenderers;
  if (!getCellRenderers) {
    throw new Error('Pattern cell renderers are not registered');
  }
  const renderers = getCellRenderers(() => ({}), {
    context: { patternColumns: ['Pattern'], sparklineColumns: ['Sparkline'] },
    toolkit,
  } as Parameters<typeof getCellRenderers>[1])({
    dataView,
    density: undefined,
    rowHeight: undefined,
    ...params,
  });

  return renderers.Sparkline as (props: DataGridCellValueElementProps) => React.ReactElement;
};

describe('patterns profile cell renderers', () => {
  it('marks only the compared pattern sparkline as selected', () => {
    const toolkit = createToolkit();
    const sparkline = getSparklineRenderer(toolkit, {
      isHistogramComparisonAvailable: true,
      searchContext: { query },
    });
    const view = render(sparkline(cellProps('failed login')));
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'unselected');

    act(() => {
      createPatternsHistogramComparison(toolkit, {
        query,
        isHistogramComparisonAvailable: true,
      }).select({ column: 'Pattern', value: 'failed login', dataView });
    });
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'selected');

    view.rerender(sparkline(cellProps('other')));
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'unselected');
  });

  it('keeps the default sparkline color when the categorized field is keyword-only', () => {
    const keywordDataView = createStubDataView({
      spec: {
        title: 'logs',
        fields: {
          message: {
            name: 'message',
            type: 'string',
            esTypes: ['keyword'],
            searchable: true,
            aggregatable: true,
          },
        },
      },
    });
    const sparkline = getSparklineRenderer(createToolkit(), {
      dataView: keywordDataView,
      isHistogramComparisonAvailable: true,
      searchContext: { query },
    });

    const view = render(sparkline(cellProps('failed login')));
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'none');
  });

  it('keeps the default sparkline color when comparison is offered without search context', () => {
    const sparkline = getSparklineRenderer(createToolkit(), {
      isHistogramComparisonAvailable: true,
    });

    const view = render(sparkline(cellProps('failed login')));
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'none');
  });

  it('keeps the default sparkline color when the query has more than one grouping', () => {
    const sparkline = getSparklineRenderer(createToolkit(), {
      isHistogramComparisonAvailable: true,
      searchContext: {
        query: {
          esql: 'FROM logs | STATS count = COUNT(*) BY Pattern = CATEGORIZE(message), host',
        },
      },
    });

    const view = render(sparkline(cellProps('failed login')));
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'none');
  });

  it('keeps the default sparkline color when comparison is not offered', () => {
    const sparkline = getSparklineRenderer(createToolkit(), {
      isHistogramComparisonAvailable: false,
      searchContext: { query },
    });

    const view = render(sparkline(cellProps('failed login')));
    expect(view.getByTestId('patternSparkline')).toHaveAttribute('data-comparison', 'none');
  });
});
