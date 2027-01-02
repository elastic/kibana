/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HostLoadedLatencyMapProps, LatencyMapProps } from '@kbn/trace-latency-map';
import { render } from '@testing-library/react';
import React from 'react';
import type { ServiceFlyoutContextValue } from '../service_flyout_context';
import { ServiceFlyoutContextProvider } from '../service_flyout_context';
import { createMockServiceFlyoutContext } from '../testing/mock_service_flyout_context';
import { ServiceFlyoutLatencyMap } from './latency_map';

const mockHostLoadedMap = jest.fn<null, [HostLoadedLatencyMapProps]>(() => null);
const mockMap = jest.fn<null, [LatencyMapProps]>(() => null);
const mockCallApmApi = jest.fn();
const mockEsql = jest.fn();

jest.mock('@kbn/trace-latency-map', () => ({
  HostLoadedLatencyMap: (props: HostLoadedLatencyMapProps) => mockHostLoadedMap(props),
  LatencyMap: (props: LatencyMapProps) => mockMap(props),
}));

jest.mock('../../../../plugin', () => ({
  getApmInternalServices: () => ({ callApmApi: mockCallApmApi }),
}));

const noop = () => undefined;

function renderMap(overrides: Partial<ServiceFlyoutContextValue> = {}) {
  const context = createMockServiceFlyoutContext(overrides);
  return render(
    <ServiceFlyoutContextProvider
      value={{
        ...context,
        deps: {
          ...context.deps,
          core: { ...context.deps.core, uiSettings: { get: () => 'Browser' } },
          data: { search: { esql: mockEsql } },
        } as unknown as ServiceFlyoutContextValue['deps'],
        indices: {
          transaction: 'traces-apm*',
          span: 'traces-apm*,traces-*.otel-*',
          error: 'logs-apm*',
          metric: 'metrics-apm*',
          onboarding: 'apm-*',
          sourcemap: 'apm-*',
        },
      }}
    >
      <ServiceFlyoutLatencyMap
        failedOnly={false}
        onSelectionChange={noop}
        onFailedOnlyChange={noop}
      />
    </ServiceFlyoutContextProvider>
  );
}

const lastHostLoadedProps = () =>
  mockHostLoadedMap.mock.calls[mockHostLoadedMap.mock.calls.length - 1][0];

describe('ServiceFlyoutLatencyMap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads the transactions of the service from the APM routes', async () => {
    mockCallApmApi.mockResolvedValue({ min: 0, p90: 0, p95: 0, p99: 0, max: 0, count: 0 });
    renderMap();

    expect(mockMap).not.toHaveBeenCalled();
    const props = lastHostLoadedProps();
    expect(props.unit).toBe('transactions');
    expect(props.timeResolutionMs).toBe(60_000);
    expect(props.source.timeRange).toEqual({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T00:15:00.000Z',
    });

    await props.loader.loadStats(props.source, { signal: new AbortController().signal });
    expect(mockCallApmApi.mock.calls[0][1].params.query).toMatchObject({
      environment: 'production',
      serviceName: 'opbeans-java',
      transactionType: 'request',
    });
  });

  it('loads the map again on a refresh, and when the type or the environment changes', () => {
    const context = createMockServiceFlyoutContext();
    renderMap();
    const before = lastHostLoadedProps().source.contextKey;

    renderMap({ filters: { ...context.filters, refreshToken: 1 } });
    const afterRefresh = lastHostLoadedProps().source.contextKey;
    renderMap({ filters: { ...context.filters, transactionType: 'page-load' } });
    const afterType = lastHostLoadedProps().source.contextKey;

    expect(new Set([before, afterRefresh, afterType]).size).toBe(3);
  });

  it('builds the map of an unprocessed OTel service from its trace documents', async () => {
    const context = createMockServiceFlyoutContext();
    mockEsql.mockResolvedValue({ rawResponse: { columns: [], values: [] } });
    renderMap({ capabilities: { ...context.capabilities, schema: 'otel' } });

    expect(mockHostLoadedMap).not.toHaveBeenCalled();
    const props = mockMap.mock.calls[0][0];
    expect(props.unit).toBe('transactions');
    expect(props.selectionCondition).toBe('service.name == "opbeans-java"');
    expect(props.mapFilters).toEqual([
      'kind IN ("Server", "Consumer")',
      'service.environment == "production"',
    ]);
    expect(props.source.indexPattern).toBe('traces-apm*,traces-apm*,traces-*.otel-*');

    await props.runEsql('FROM traces-*');
    expect(mockEsql).toHaveBeenCalledWith({ query: 'FROM traces-*' }, expect.anything());
  });
});
