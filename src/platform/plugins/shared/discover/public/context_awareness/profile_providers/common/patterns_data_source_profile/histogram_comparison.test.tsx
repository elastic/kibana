/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import {
  PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS,
  type PatternsHistogramComparisonState,
} from '../../../../../common/context_awareness';
import type { ContextAwarenessToolkit } from '../../../toolkit';
import {
  createPatternsHistogramComparison,
  getComparableCategorizeColumn,
  getPatternsRowAdditionalLeadingControls,
  publishPatternsHistogramComparison,
} from './histogram_comparison';

const dataView = createStubDataView({ spec: {} });
const query = {
  esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)',
};
const countParams = {
  timeField: '@timestamp',
  timeColumn: 'timestamp',
  interval: '30 minute',
  isApproximate: false,
};

const createToolkit = () => {
  const state$ = new BehaviorSubject<PatternsHistogramComparisonState>(
    PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS
  );
  const toolkit = {
    getStateAdapter: () => ({
      getState: () => state$.getValue(),
      getState$: () => state$,
      setState: (state: PatternsHistogramComparisonState) => state$.next(state),
      updateState: (update: Partial<PatternsHistogramComparisonState>) =>
        state$.next({ ...state$.getValue(), ...update }),
    }),
  } as unknown as ContextAwarenessToolkit;

  return { toolkit, state$ };
};

describe('patterns histogram comparison', () => {
  it('accepts exactly one CATEGORIZE grouping', () => {
    expect(getComparableCategorizeColumn(query.esql)).toBe('CATEGORIZE(message)');
    expect(
      getComparableCategorizeColumn(
        'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message), host'
      )
    ).toBeUndefined();
    expect(getComparableCategorizeColumn('FROM logs | STATS count = COUNT(*)')).toBeUndefined();
  });

  it('stores one document query and drops it when the source query changes', async () => {
    const { toolkit, state$ } = createToolkit();
    const published = publishPatternsHistogramComparison(toolkit, {
      label: '.*?Failed login for .+? from .+?',
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login for .+? from .+?',
      query,
      dataView,
    });

    expect(published).toBe(true);
    expect(state$.getValue().documentQuery).toContain('RLIKE');
    expect(state$.getValue().value).toBe('.*?Failed login for .+? from .+?');

    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      defaultHistogramAvailable: true,
    });
    const selection = await firstValueFrom(controller.selection$);
    expect(selection?.getCountQuery(countParams).esql).toBe(
      'FROM logs | STATS count = COUNT(*) BY `CATEGORIZE(message)` = CATEGORIZE(message), ' +
        'timestamp = BUCKET(@timestamp, 30 minute) ' +
        '| WHERE `CATEGORIZE(message)` == ".*?Failed login for .+? from .+?"'
    );
    expect(selection?.label).toBe('Failed login for from');
    expect(selection?.value).toBe('.*?Failed login for .+? from .+?');

    const storedState = state$.getValue();
    publishPatternsHistogramComparison(toolkit, {
      label: '.*?Failed login for .+? from .+?',
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login for .+? from .+?',
      query,
      dataView,
    });
    expect(state$.getValue()).toBe(storedState);

    const stale = createPatternsHistogramComparison(toolkit, {
      query: { esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(other)' },
      defaultHistogramAvailable: true,
    });
    expect(await firstValueFrom(stale.selection$)).toBeUndefined();
  });

  it.each([
    { name: 'Fast mode', prefix: 'FROM logs', isApproximate: true },
    { name: 'a sampled query', prefix: 'FROM logs | SAMPLE 0.1', isApproximate: false },
  ])('uses the existing document filter with $name', async ({ prefix, isApproximate }) => {
    const { toolkit, state$ } = createToolkit();
    const sourceQuery = {
      esql: `${prefix} | STATS total = COUNT(*) BY Pattern = CATEGORIZE(message)`,
    };
    const pattern = '.*?Failed login for .+? from .+?';
    publishPatternsHistogramComparison(toolkit, {
      label: pattern,
      column: 'Pattern',
      value: pattern,
      query: sourceQuery,
      dataView,
    });

    const selection = await firstValueFrom(
      createPatternsHistogramComparison(toolkit, {
        query: sourceQuery,
        defaultHistogramAvailable: true,
      }).selection$
    );
    const { documentQuery } = state$.getValue();
    expect(documentQuery).toContain('MATCH');
    expect(documentQuery).toContain('RLIKE');
    expect(selection?.getCountQuery({ ...countParams, isApproximate })).toEqual({
      esql: `${documentQuery} | STATS count = COUNT(*) BY \`timestamp\` = BUCKET(\`@timestamp\`, 30 minute)`,
    });
  });

  it('clears the selection and lets the next profile handle an empty publication', () => {
    const { toolkit, state$ } = createToolkit();
    publishPatternsHistogramComparison(toolkit, {
      label: '.*?Failed login.*?',
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login.*?',
      query,
      dataView,
    });

    expect(publishPatternsHistogramComparison(toolkit, undefined)).toBe(false);
    expect(state$.getValue()).toEqual(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS);
  });

  it('uses a stop tooltip while the pattern is selected', () => {
    const { toolkit } = createToolkit();
    const getControls = getPatternsRowAdditionalLeadingControls;
    if (!getControls) {
      throw new Error('Pattern comparison controls are not registered');
    }
    const controls = getControls(() => [], { toolkit } as Parameters<typeof getControls>[1])({
      dataView,
      query,
      histogramComparisonEnabled: true,
    });
    const compareControl = controls?.[0];
    if (!compareControl) {
      throw new Error('Compare control was not created');
    }
    const Control = ({
      label,
      tooltipContent,
    }: {
      label: string;
      tooltipContent?: React.ReactNode;
    }) => <button aria-label={label}>{tooltipContent}</button>;
    const record = {
      flattened: { 'CATEGORIZE(message)': '.*?Failed login.*?' },
    } as unknown as Parameters<typeof compareControl.render>[1]['record'];
    const renderControl = () => compareControl.render(Control, { record, rowIndex: 0 });

    const view = render(renderControl());
    expect(screen.getByRole('button', { name: 'Compare with total' }).textContent).toContain(
      'total document volume'
    );

    act(() => {
      publishPatternsHistogramComparison(toolkit, {
        label: '.*?Failed login.*?',
        column: 'CATEGORIZE(message)',
        value: '.*?Failed login.*?',
        query,
        dataView,
      });
    });
    view.rerender(renderControl());

    expect(screen.getByRole('button', { name: 'Stop comparing with total' })).toHaveTextContent(
      'Stop comparing this pattern with total document volume.'
    );
  });
});
