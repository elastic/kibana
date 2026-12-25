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
import { BehaviorSubject, defer, finalize, firstValueFrom } from 'rxjs';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import { buildDataTableRecord } from '@kbn/discover-utils';
import * as esqlUtils from '@kbn/esql-utils';
import {
  PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS,
  type PatternsHistogramComparisonState,
} from '../../../../../common/context_awareness';
import { createProfileProviderSharedServicesMock } from '../../../__mocks__';
import { DataSourceCategory } from '../../../profiles';
import type { ContextAwarenessToolkit } from '../../../toolkit';
import {
  createPatternsHistogramComparison,
  getPatternsRowAdditionalLeadingControls,
} from './histogram_comparison';
import { createPatternsDataSourceProfileProvider } from './profile';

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
  it('stores one document query, replaces it, and clears it when the source query changes', async () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    const pattern = '.*?Failed login for .+? from .+?';
    controller.select({ column: 'CATEGORIZE(message)', value: pattern, dataView });

    expect(state$.getValue().documentQuery).toBe(
      'FROM logs | WHERE MATCH(message, "Failed login for from", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
    );
    expect(state$.getValue().value).toBe(pattern);
    const selection = await firstValueFrom(controller.selection$);
    expect(selection?.documentQuery).toBe(state$.getValue().documentQuery);
    expect(selection?.label).toBe('Failed login for from');
    expect(selection?.value).toBe(pattern);

    const storedState = state$.getValue();
    controller.select({ column: 'CATEGORIZE(message)', value: pattern, dataView });
    expect(state$.getValue()).toBe(storedState);

    controller.select({ column: 'CATEGORIZE(message)', value: '.*?other pattern.*?', dataView });
    expect(state$.getValue().value).toBe('.*?other pattern.*?');
    expect(state$.getValue()).not.toBe(storedState);

    const changedQuery = { esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(other)' };
    const stale = createPatternsHistogramComparison(toolkit, {
      query: changedQuery,
      isHistogramComparisonAvailable: true,
    });
    expect(await firstValueFrom(stale.selection$)).toBeUndefined();
    stale.clearStaleSelection({ query: changedQuery, isHistogramComparisonAvailable: true });
    expect(state$.getValue()).toEqual(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS);
  });

  it('clears a stored pattern when the chart query is no longer ES|QL', () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    controller.select({ column: 'CATEGORIZE(message)', value: '.*?Failed login.*?', dataView });

    controller.clearStaleSelection({
      query: { query: 'message: error', language: 'kuery' },
      isHistogramComparisonAvailable: false,
    });

    expect(state$.getValue()).toEqual(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS);
  });

  it('counts the histogram source, including its header and without dropped fields', () => {
    const { toolkit, state$ } = createToolkit();
    const esql =
      'SET approximation = TRUE; FROM logs | KEEP message, code, @timestamp | DROP host | WHERE code == 404 | STATS count = COUNT(*) BY CATEGORIZE(message)';
    const controller = createPatternsHistogramComparison(toolkit, {
      query: { esql },
      isHistogramComparisonAvailable: true,
    });
    controller.select({
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login.*?',
      dataView,
    });

    expect(state$.getValue().documentQuery).toBe(
      'SET approximation = TRUE; FROM logs | WHERE code == 404 | WHERE MATCH(message, "Failed login", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
    );
  });

  it('stores a comparison for an unaliased lowercase categorize', () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query: { esql: 'FROM logs | STATS count = COUNT(*) BY categorize(message)' },
      isHistogramComparisonAvailable: true,
    });

    controller.select({ column: 'categorize(message)', value: '.*?Failed login.*?', dataView });

    expect(state$.getValue().documentQuery).toBe(
      'FROM logs | WHERE MATCH(message, "Failed login", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
    );
  });

  it('keeps implicit column names in the comparison query', () => {
    const { toolkit, state$ } = createToolkit();
    const esql =
      'FROM logs | EVAL to_lower(level) | WHERE `to_lower(level)` == "error" | STATS count = COUNT(*) BY CATEGORIZE(message)';
    const controller = createPatternsHistogramComparison(toolkit, {
      query: { esql },
      isHistogramComparisonAvailable: true,
    });

    controller.select({ column: 'CATEGORIZE(message)', value: '.*?Failed login.*?', dataView });

    expect(state$.getValue().documentQuery).toBe(
      'FROM logs | EVAL to_lower(level) | WHERE `to_lower(level)` == "error" | WHERE MATCH(message, "Failed login", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
    );
  });

  it('keeps one header when the comparison has no filter', () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query: {
        esql: 'SET approximation = TRUE; FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)',
      },
      isHistogramComparisonAvailable: true,
    });

    controller.select({ column: 'CATEGORIZE(message)', value: '.*?Failed login.*?', dataView });

    expect(state$.getValue().documentQuery).toBe(
      'SET approximation = TRUE; FROM logs | WHERE MATCH(message, "Failed login", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
    );
  });

  it('keeps a stored pattern while the chart cannot compare', () => {
    const { toolkit, state$ } = createToolkit();
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    controller.select({ column: 'CATEGORIZE(message)', value: '.*?Failed login.*?', dataView });

    controller.clearStaleSelection({ query, isHistogramComparisonAvailable: false });

    expect(state$.getValue().value).toBe('.*?Failed login.*?');
  });

  it('shares a stable chart comparison until the selected row changes or clears', async () => {
    const { toolkit, state$ } = createToolkit();
    const { profile } = createPatternsDataSourceProfileProvider(
      createProfileProviderSharedServicesMock()
    );
    const params = { query, isHistogramComparisonAvailable: true };
    const controller = createPatternsHistogramComparison(toolkit, params);
    const chart = profile.getHistogramComparison?.(() => undefined, {
      context: {
        category: DataSourceCategory.Default,
        patternColumns: ['CATEGORIZE(message)'],
        sparklineColumns: [],
      },
      toolkit,
    })(params);
    if (!chart) {
      throw new Error('Expected a comparison controller');
    }

    const comparison$ = chart.getComparison$(jest.fn());
    const onChange = jest.fn();
    const subscription = comparison$.subscribe(onChange);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    const row = { column: 'CATEGORIZE(message)', value: '.*?Failed login.*?', dataView };
    controller.select(row);
    const comparison = await firstValueFrom(comparison$);
    expect(comparison?.description).toBe('Failed login');
    expect(await firstValueFrom(chart.key$)).toBe(comparison?.key);
    state$.next({ ...state$.getValue() });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(await firstValueFrom(comparison$)).toBe(comparison);

    controller.select({ ...row, value: '.*?other pattern.*?' });
    const next = await firstValueFrom(comparison$);
    expect(next?.description).toBe('other pattern');
    next?.onClear();
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(await firstValueFrom(chart.key$)).toBeUndefined();
    subscription.unsubscribe();
  });

  describe('cascade row headers', () => {
    const row = {
      id: 'row',
      column: 'CATEGORIZE(message)',
      value: '.*?Failed login.*?',
      isMobile: false,
    };
    const params = { dataView, query, isHistogramComparisonAvailable: true };
    const previousAction = { iconType: 'plus', 'aria-label': 'Earlier action', onClick: jest.fn() };
    const previous = () => ({ additionalActions: [previousAction] });
    const setup = () => {
      const { toolkit, state$ } = createToolkit();
      const { profile } = createPatternsDataSourceProfileProvider(
        createProfileProviderSharedServicesMock()
      );
      const accessor = profile.getCascadeRowHeaderConfiguration?.(() => previous, {
        context: {
          category: DataSourceCategory.Default,
          patternColumns: [row.column],
          sparklineColumns: [],
        },
        toolkit,
      });
      if (!accessor) {
        throw new Error('Expected a cascade header accessor');
      }
      return { accessor, state$, controller: createPatternsHistogramComparison(toolkit, params) };
    };

    it('preserves earlier actions and selects and clears a pattern without a sparkline column', async () => {
      const { accessor, controller, state$ } = setup();
      const configure = accessor(params);
      const header = configure?.(row);
      expect(header?.additionalActions?.[0]).toBe(previousAction);
      expect(header?.comparison).toBe('unselected');
      const action = header?.additionalActions?.[1];
      const view = render(<button onClick={action?.onClick}>Compare</button>);
      fireEvent.click(screen.getByRole('button'));
      expect(state$.getValue().value).toBe(row.value);
      const selection = await firstValueFrom(controller.selection$);
      const selected = configure?.({ ...row, comparisonKey: selection?.key });
      expect(selected?.comparison).toBe('selected');
      expect(selected?.additionalActions?.[1].iconType).toBe('eyeSlash');
      view.rerender(<button onClick={selected?.additionalActions?.[1].onClick}>Clear</button>);
      fireEvent.click(screen.getByRole('button'));
      expect(state$.getValue()).toEqual(PATTERNS_HISTOGRAM_COMPARISON_STATE_DEFAULTS);
    });

    it('offers no compare action when the categorized field is keyword-only', () => {
      const { accessor } = setup();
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
      expect(accessor({ ...params, dataView: keywordDataView })).toBe(previous);
    });

    it('keeps earlier configuration for unavailable histograms, unsupported queries and invalid rows', () => {
      const { accessor } = setup();
      expect(accessor({ ...params, isHistogramComparisonAvailable: false })).toBe(previous);
      expect(accessor({ ...params, query: { esql: `${query.esql}, host` } })).toBe(previous);
      const configure = accessor(params);
      expect(configure?.({ ...row, column: 'host' })).toEqual(previous());
      expect(configure?.({ ...row, value: '' })).toEqual(previous());
      expect(configure?.({ ...row, value: esqlUtils.GROUP_NOT_SET_VALUE })).toEqual(previous());
    });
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

  it('derives one selection for every subscriber and releases it when the last one leaves', () => {
    const storedSelection = (value: string): PatternsHistogramComparisonState => ({
      column: 'CATEGORIZE(message)',
      value,
      documentQuery: `FROM logs | WHERE MATCH(message, "${value}")`,
      sourceQuery: query.esql,
      sourceVariables: '[]',
    });
    const state$ = new BehaviorSubject(storedSelection('.*?first.*?'));
    let subscriptions = 0;
    const toolkit = {
      getStateAdapter: () => ({
        getState: () => state$.getValue(),
        getState$: () =>
          defer(() => {
            subscriptions += 1;
            return state$;
          }).pipe(
            finalize(() => {
              subscriptions -= 1;
            })
          ),
        setState: (state: PatternsHistogramComparisonState) => state$.next(state),
        updateState: (update: Partial<PatternsHistogramComparisonState>) =>
          state$.next({ ...state$.getValue(), ...update }),
      }),
    } as unknown as ContextAwarenessToolkit;
    const controller = createPatternsHistogramComparison(toolkit, {
      query,
      isHistogramComparisonAvailable: true,
    });
    const received: Array<Array<string | undefined>> = [[], []];
    const subscriptionsToSelection = received.map((values) =>
      controller.selection$.subscribe((selection) => values.push(selection?.value))
    );

    expect(subscriptions).toBe(1);
    expect(received[0]).toEqual(['.*?first.*?']);
    expect(received[1]).toEqual(received[0]);

    subscriptionsToSelection[1].unsubscribe();
    expect(subscriptions).toBe(1);

    subscriptionsToSelection[0].unsubscribe();
    expect(subscriptions).toBe(0);

    state$.next(storedSelection('.*?second.*?'));
    const reconnected: Array<string | undefined> = [];
    const reconnectedSubscription = controller.selection$.subscribe((selection) =>
      reconnected.push(selection?.value)
    );

    expect(subscriptions).toBe(1);
    expect(reconnected).toEqual(['.*?second.*?']);
    reconnectedSubscription.unsubscribe();
    expect(subscriptions).toBe(0);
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

  const setupRowControls = (rowDataView = dataView) => {
    const { toolkit } = createToolkit();
    const getControls = getPatternsRowAdditionalLeadingControls;
    if (!getControls) {
      throw new Error('Pattern comparison controls are not registered');
    }
    return (
      getControls(() => [], { toolkit } as Parameters<typeof getControls>[1])({
        dataView: rowDataView,
        query,
        isHistogramComparisonAvailable: true,
      }) ?? []
    );
  };

  const setupRowControl = () => {
    const compareControl = setupRowControls()[0];
    if (!compareControl) {
      throw new Error('Compare control was not created');
    }
    return compareControl;
  };

  it('offers no compare control when the categorized field is keyword-only', () => {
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
    expect(setupRowControls(keywordDataView)).toEqual([]);
  });

  it('does not offer comparison for a null pattern in the flat table', () => {
    const compareControl = setupRowControl();
    const record = buildDataTableRecord({ _id: '1', _index: 'logs', _source: {} });
    record.flattened['CATEGORIZE(message)'] = null;
    expect(compareControl.isAvailable?.({ record, rowIndex: 0 })).toBe(false);
  });

  it('uses a stop tooltip while the pattern is selected', () => {
    const compareControl = setupRowControl();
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
