/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Datatable } from '@kbn/expressions-plugin/common';
import type {
  LensXYOverlayData,
  LensXYOverlayDatum,
  LensXYOverlayMatchContext,
} from '@kbn/lens-common';
import { createExemplarsOverlayProvider } from './exemplars_overlay_provider';
import { getExemplarsQuery } from './exemplars_query';

const TS_QUERY =
  'TS metrics-* | STATS value = PERCENTILE(http.server.request.duration, 95) BY TBUCKET(100)';

const LENS_CHILD_CONTEXT = { type: 'lens', name: 'lnsXY' };
const METRICS_GRID_CONTEXT = {
  type: 'application',
  name: 'discover',
  page: 'app',
  description: 'metrics experience chart data',
  meta: { profile_id: 'metrics-data-source-profile', metric_id: 'chart-1', metric_type: 'lnsXY' },
  child: LENS_CHILD_CONTEXT,
};
const DISCOVER_HISTOGRAM_CONTEXT = {
  type: 'application',
  name: 'discover',
  page: 'app',
  child: LENS_CHILD_CONTEXT,
};
const DASHBOARD_CONTEXT = {
  type: 'dashboard',
  description: 'My dashboard',
  child: LENS_CHILD_CONTEXT,
};

const getContext = (
  executionContext: LensXYOverlayMatchContext['executionContext'],
  esql: string = TS_QUERY
): LensXYOverlayMatchContext => ({
  layers: [{ layerId: 'layer1', esql }],
  executionContext,
});

const table: Datatable = {
  type: 'datatable',
  columns: [],
  rows: [
    { '@timestamp': '2026-11-06T11:24:00.890Z', value: 0.003, trace_id: 'abc' },
    { '@timestamp': 'not a date', value: 0.001 },
  ],
};

const createTelemetry = () => ({ trackExemplarInspected: jest.fn() });

describe('createExemplarsOverlayProvider', () => {
  const provider = createExemplarsOverlayProvider({
    isEnabled: () => true,
    onExemplarClick: jest.fn(),
    telemetry: createTelemetry(),
  });

  describe('isApplicable', () => {
    it.each([
      ['the Metrics grid', METRICS_GRID_CONTEXT],
      ['the Discover histogram', DISCOVER_HISTOGRAM_CONTEXT],
      ['a dashboard', DASHBOARD_CONTEXT],
    ])('applies to TS STATS layers rendered by %s', (_, executionContext) => {
      const context = getContext(executionContext);
      expect(provider.isApplicable(context, context.layers[0])).toBe(true);
    });

    it.each([
      ['an unknown surface', { type: 'lens', name: 'lnsXY' }],
      ['another app', { type: 'application', name: 'lens' }],
      ['no execution context', undefined],
    ])('does not apply to %s', (_, executionContext) => {
      const context = getContext(executionContext);
      expect(provider.isApplicable(context, context.layers[0])).toBe(false);
    });

    it('follows the latest isEnabled value on each evaluation', () => {
      let isEnabled = false;
      const flaggedProvider = createExemplarsOverlayProvider({
        isEnabled: () => isEnabled,
        onExemplarClick: jest.fn(),
        telemetry: createTelemetry(),
      });
      const context = getContext(METRICS_GRID_CONTEXT);

      expect(flaggedProvider.isApplicable(context, context.layers[0])).toBe(false);
      isEnabled = true;
      expect(flaggedProvider.isApplicable(context, context.layers[0])).toBe(true);
    });
  });

  it('fetches exemplars, draws valid rows and opens the clicked exemplar', async () => {
    const onExemplarClick = jest.fn();
    const telemetry = createTelemetry();
    const clickableProvider = createExemplarsOverlayProvider({
      isEnabled: () => true,
      onExemplarClick,
      telemetry,
    });
    const executeEsql = jest.fn().mockResolvedValue(table);

    const overlay = await clickableProvider.fetchOverlay({
      layer: { layerId: 'layer1', esql: TS_QUERY },
      filters: [],
      queries: [],
      abortSignal: new AbortController().signal,
      executeEsql,
    });

    expect(executeEsql).toHaveBeenCalledWith(
      getExemplarsQuery(TS_QUERY),
      expect.objectContaining({ title: 'Exemplars' })
    );
    expect(overlay).toEqual({
      type: 'points',
      title: 'Exemplars',
      data: [table.rows[0]],
      xAccessor: expect.any(Function),
      yAccessor: 'value',
    });
    const { xAccessor, data } = overlay as LensXYOverlayData;
    expect((xAccessor as (row: LensXYOverlayDatum) => number)(data[0])).toBe(
      Date.parse('2026-11-06T11:24:00.890Z')
    );

    clickableProvider.onPointClick?.({
      providerId: clickableProvider.id,
      layerId: 'layer1',
      datum: data[0],
    });

    expect(onExemplarClick).toHaveBeenCalledWith({
      timestamp: '2026-11-06T11:24:00.890Z',
      value: 0.003,
      fields: expect.objectContaining({ trace_id: 'abc' }),
    });
    expect(telemetry.trackExemplarInspected).toHaveBeenCalledWith({ has_trace: false });
  });

  it('reports a clicked exemplar with a span as having a trace', () => {
    const telemetry = createTelemetry();
    const clickableProvider = createExemplarsOverlayProvider({
      isEnabled: () => true,
      onExemplarClick: jest.fn(),
      telemetry,
    });

    clickableProvider.onPointClick?.({
      providerId: clickableProvider.id,
      layerId: 'layer1',
      datum: {
        '@timestamp': '2026-11-06T11:24:00.890Z',
        value: 0.003,
        trace_id: 'abc',
        span_id: 'def',
      },
    });

    expect(telemetry.trackExemplarInspected).toHaveBeenCalledWith({ has_trace: true });
  });
});
