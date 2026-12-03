/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { getTraceListColumns } from './trace_list';

type ColumnsParams = Parameters<typeof getTraceListColumns>[0];
type TraceGroup = Parameters<
  NonNullable<ReturnType<typeof getTraceListColumns>[number]['render']>
>[1];

const pageQuery: ColumnsParams['query'] = {
  rangeFrom: 'now-15m',
  rangeTo: 'now',
  kuery: 'service.name: "frontend"',
  environment: 'production',
  comparisonEnabled: false,
};

const selection: LatencyMapSelection = {
  from: '2026-01-01T10:05:00.000Z',
  to: '2026-01-01T10:10:00.000Z',
  minDuration: 1_000_000_000,
  maxDuration: 3_000_000_000,
};

const selectionQuery = {
  latencyMapFrom: selection.from,
  latencyMapTo: selection.to,
  latencyMapMinDuration: '1000000000',
  latencyMapMaxDuration: '3000000000',
  latencyMapSelectionFailedOnly: 'true',
  latencyMapFailedOnly: 'true',
};

const traceGroup: TraceGroup = {
  key: { 'service.name': 'frontend', 'transaction.name': 'GET /checkout' },
  serviceName: 'frontend',
  transactionName: 'GET /checkout',
  transactionType: 'request',
  agentName: 'nodejs',
  averageResponseTime: 2_000_000,
  transactionsPerMinute: 2,
  impact: 100,
};

const getColumns = (params: Partial<ColumnsParams> = {}) => {
  const link = jest.fn<string, Parameters<ColumnsParams['link']>>(() => '/link');
  const columns = getTraceListColumns({ query: pageQuery, link, ...params });
  const column = (field: string) => {
    const found = columns.find((candidate) => candidate.field === field);
    if (!found) throw new Error(`No column ${field}`);
    return found;
  };
  // A column renders to an element whose props are the link it would show.
  const renderCell = (field: string) => column(field).render?.('', traceGroup) as ReactElement;
  return { link, column, renderCell };
};

/** The query of the transaction link of a row. */
const getTransactionLinkQuery = (params?: Partial<ColumnsParams>) => {
  const { link, renderCell } = getColumns(params);
  renderCell('transactionName');
  expect(link).toHaveBeenCalledTimes(1);
  const [path, linkParams] = link.mock.calls[0];
  expect(path).toBe('/services/{serviceName}/transactions/view');
  expect(linkParams.path).toEqual({ serviceName: 'frontend' });
  return linkParams.query;
};

describe('getTraceListColumns', () => {
  describe('without a selection', () => {
    it('links a trace group to its transaction over the range of the page', () => {
      expect(getTransactionLinkQuery()).toEqual({
        ...pageQuery,
        transactionName: 'GET /checkout',
        transactionType: 'request',
        serviceGroup: '',
        showCriticalPath: false,
      });
    });

    it('says nothing of an estimate', () => {
      const { column } = getColumns();
      expect(column('averageResponseTime').nameTooltip).toBeUndefined();
      expect(column('impact').nameTooltip?.content).not.toMatch(/estimated/i);
    });
  });

  describe('with a selection', () => {
    const query = { ...pageQuery, ...selectionQuery };

    it('links a trace group to its transaction over the window and the durations selected', () => {
      expect(getTransactionLinkQuery({ query, selection })).toEqual({
        ...pageQuery,
        rangeFrom: selection.from,
        rangeTo: selection.to,
        sampleRangeFrom: 1_000_000,
        sampleRangeTo: 3_000_000,
        transactionName: 'GET /checkout',
        transactionType: 'request',
        serviceGroup: '',
        showCriticalPath: false,
      });
    });

    it('keeps the params of the map out of the links to other pages', () => {
      const { renderCell } = getColumns({ query, selection });
      expect(renderCell('serviceName').props.query).toEqual({
        ...pageQuery,
        transactionType: 'request',
        serviceGroup: '',
      });
    });

    it('keeps the params of a map that is off out of the links too', () => {
      expect(getTransactionLinkQuery({ query })).toEqual({
        ...pageQuery,
        transactionName: 'GET /checkout',
        transactionType: 'request',
        serviceGroup: '',
        showCriticalPath: false,
      });
    });
  });

  describe('with an estimated latency', () => {
    it('says so on the latency and on the impact, which is calculated from it', () => {
      const { column } = getColumns({ selection, isLatencyEstimated: true });
      expect(column('averageResponseTime').nameTooltip?.content).toMatch(/estimated/i);
      expect(column('impact').nameTooltip?.content).toMatch(/estimated/i);
      expect(column('transactionsPerMinute').nameTooltip).toBeUndefined();
    });
  });
});
