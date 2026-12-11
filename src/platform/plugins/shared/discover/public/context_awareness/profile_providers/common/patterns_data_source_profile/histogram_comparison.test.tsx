/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import * as esqlUtils from '@kbn/esql-utils';
import {
  PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS,
  type PatternsHistogramComparisonState,
} from '../../../../../common/context_awareness';
import type { ContextAwarenessToolkit } from '../../../toolkit';
import {
  createPatternsHistogramComparison,
  getComparableCategorizeColumn,
  getPatternsRowAdditionalLeadingControls,
} from './histogram_comparison';

const dataView = createStubDataView({ spec: {} });
const query = {
  esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)',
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

  it('stores one document query, replaces it, and hides it when the source query changes', async () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    const pattern = '.*?Failed login for .+? from .+?';
    controller.select({ column: 'CATEGORIZE(message)', value: pattern, dataView });

    expect(state$.getValue().documentQuery).toContain('RLIKE');
    expect(state$.getValue().value).toBe(pattern);
    const selection = await firstValueFrom(controller.selection$);
    expect(selection?.documentQuery).toContain('MATCH');
    expect(selection?.label).toBe('Failed login for from');
    expect(selection?.value).toBe(pattern);

    const storedState = state$.getValue();
    controller.select({ column: 'CATEGORIZE(message)', value: pattern, dataView });
    expect(state$.getValue()).toBe(storedState);

    controller.select({ column: 'CATEGORIZE(message)', value: '.*?other pattern.*?', dataView });
    expect(state$.getValue().value).toBe('.*?other pattern.*?');
    expect(state$.getValue()).not.toBe(storedState);

    const stale = createPatternsHistogramComparison(toolkit, {
      query: { esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(other)' },
      isHistogramComparisonAvailable: true,
    });
    expect(await firstValueFrom(stale.selection$)).toBeUndefined();
    expect(state$.getValue().value).toBe('.*?other pattern.*?');
  });

  it('clears this profile when the document query cannot be built', () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    controller.select({
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login.*?',
      dataView,
    });
    expect(state$.getValue().documentQuery).not.toHaveLength(0);

    jest.spyOn(esqlUtils, 'constructCascadeQuery').mockImplementationOnce(() => {
      throw new Error('Query is malformed');
    });
    controller.select({ column: 'CATEGORIZE(message)', value: '.*?other pattern.*?', dataView });

    expect(state$.getValue()).toEqual(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS);
  });

  it('clears the selection', () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    controller.select({
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login.*?',
      dataView,
    });

    controller.clear();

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
    const record = {
      flattened: { 'CATEGORIZE(message)': '.*?Failed login.*?' },
    } as unknown as Parameters<typeof compareControl.render>[1]['record'];
    const Control: Parameters<typeof compareControl.render>[0] = ({
      label,
      tooltipContent,
      onClick,
    }) => (
      <button aria-label={label} onClick={() => onClick?.({ rowIndex: 0, record })}>
        {tooltipContent}
      </button>
    );
    const renderControl = () => compareControl.render(Control, { record, rowIndex: 0 });

    const view = render(renderControl());
    expect(screen.getByRole('button', { name: 'Compare with total' }).textContent).toContain(
      'total document volume'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Compare with total' }));
    view.rerender(renderControl());

    expect(screen.getByRole('button', { name: 'Stop comparing with total' })).toHaveTextContent(
      'Stop comparing this pattern with total document volume.'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop comparing with total' }));
    view.rerender(renderControl());

    expect(screen.getByRole('button', { name: 'Compare with total' })).toBeInTheDocument();
  });
});
