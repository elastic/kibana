/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { getNoItemsMessage, getTraceListColumns } from './trace_list';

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
        rangeTo: '2026-01-01T10:09:59.999Z',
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

  describe('with the trace groups narrowed to the failed traces', () => {
    it('links a trace group to its transaction over the failed traces alone', () => {
      expect(getTransactionLinkQuery({ failedOnly: true }).kuery).toBe(
        '(service.name: "frontend") AND event.outcome : "failure"'
      );
    });

    it('keeps the failed restriction with a selection, and with none', () => {
      expect(getTransactionLinkQuery({ selection, failedOnly: true })).toEqual(
        expect.objectContaining({
          rangeFrom: selection.from,
          kuery: '(service.name: "frontend") AND event.outcome : "failure"',
        })
      );
    });

    it('restricts the failed traces alone when the page has no kuery', () => {
      expect(
        getTransactionLinkQuery({ query: { ...pageQuery, kuery: '' }, failedOnly: true }).kuery
      ).toBe('event.outcome : "failure"');
    });

    it('leaves the kuery as it is while the trace groups are not narrowed to failures', () => {
      expect(getTransactionLinkQuery({ selection }).kuery).toBe(pageQuery.kuery);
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

describe('getNoItemsMessage', () => {
  it('says nothing was found when the table has no rows', () => {
    render(getNoItemsMessage(false));
    expect(screen.getByText('No traces found for this query')).toBeInTheDocument();
  });

  it('says the results are incomplete when the groups were read in part', () => {
    render(getNoItemsMessage(true));
    expect(screen.getByText('The results are incomplete')).toBeInTheDocument();
    expect(screen.queryByText('No traces found for this query')).not.toBeInTheDocument();
  });
});
