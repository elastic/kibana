/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('@kbn/datemath', () => ({
  __esModule: true,
  default: {
    ...jest.requireActual('@kbn/datemath').default,
    parse: jest.fn((val: string, opts?: { roundUp?: boolean }) => ({
      isValid: () => true,
      toISOString: () => (opts?.roundUp ? '2024-01-08T00:00:00.000Z' : '2024-01-01T00:00:00.000Z'),
    })),
  },
}));

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getESQLTimeField: jest.fn(),
}));

import type { HttpStart } from '@kbn/core/public';
import dateMath from '@kbn/datemath';
import type { Filter, Query } from '@kbn/es-query';
import { getESQLTimeField } from '@kbn/esql-utils';
import { ESQLVariableType } from '@kbn/esql-types';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import { fetchEsqlData } from './fetch_esql_data';

const mockGetESQLTimeField = getESQLTimeField as jest.MockedFunction<typeof getESQLTimeField>;

const mockHttp = {} as HttpStart;
const mockEsql = jest.fn();
const mockSearch = { esql: mockEsql };
const mockSignal = new AbortController().signal;
const esqlQuery = 'FROM logs | STATS count = COUNT(*)';
const mockResponse = { columns: [], values: [], all_columns: [] };

beforeEach(() => {
  jest.clearAllMocks();
  mockEsql.mockResolvedValue({ rawResponse: mockResponse });
  mockGetESQLTimeField.mockResolvedValue(undefined);
});

describe('fetchEsqlData', () => {
  it('returns the rawResponse from the esql search', async () => {
    const result = await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);
    expect(result).toBe(mockResponse);
  });

  // The search applies what it is handed, as it does for Discover and Lens, so these only check
  // what the panel hands over.
  describe('filters and query', () => {
    it('sends the query as written, without a DSL filter of its own', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);

      const [params] = mockEsql.mock.calls[0];
      expect(params.query).toBe(esqlQuery);
      expect(params).not.toHaveProperty('filter');
    });

    it('hands the filters, ES|QL pills included, and the KQL query to the search', async () => {
      const filters: Filter[] = [
        {
          meta: { index: 'logs-*', alias: null, disabled: false, negate: false },
          query: { match_phrase: { 'host.name': 'web-01' } },
        },
        {
          meta: { kind: 'esql', key: 'size', type: 'phrase', params: { query: 'big' } },
          query: { match_phrase: { size: 'big' } },
        },
      ];
      const kqlQuery: Query = { language: 'kuery', query: 'host.name: "web-01"' };

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        filters,
        query: kqlQuery,
      });

      expect(mockEsql.mock.calls[0][0]).toMatchObject({
        query: esqlQuery,
        kibanaQueryContext: { kibanaFilters: filters, kqlQuery },
      });
    });
  });

  describe('time range', () => {
    const timeRange = { from: 'now-7d', to: 'now' };

    it('hands the range, made absolute, and the time field of the query to the search', async () => {
      mockGetESQLTimeField.mockResolvedValue('@timestamp');

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, timeRange, mockSignal);

      expect(mockGetESQLTimeField).toHaveBeenCalledWith({ query: esqlQuery, http: mockHttp });
      expect(mockEsql.mock.calls[0][0].kibanaQueryContext).toMatchObject({
        timeRange: { from: '2024-01-01T00:00:00.000Z', to: '2024-01-08T00:00:00.000Z' },
        timeField: '@timestamp',
      });
    });

    it('does not look for a time field without a time range', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);

      expect(mockGetESQLTimeField).not.toHaveBeenCalled();
      expect(mockEsql.mock.calls[0][0].kibanaQueryContext.timeField).toBeUndefined();
    });

    it.each([
      ['the query has none', () => mockGetESQLTimeField.mockResolvedValue(undefined)],
      [
        'the field caps cannot be read',
        () => mockGetESQLTimeField.mockRejectedValue(new Error('field caps unavailable')),
      ],
    ])('hands over no time field when %s, and still fetches', async (_, arrange) => {
      arrange();

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, timeRange, mockSignal);

      const { kibanaQueryContext } = mockEsql.mock.calls[0][0];
      expect(kibanaQueryContext.timeField).toBeUndefined();
      // The range still fills `?_tstart` and `?_tend` for a query that uses them.
      expect(kibanaQueryContext.timeRange).toBeDefined();
    });

    it.each([
      ['a relative date with an unknown unit', 'now-15x'],
      ['an absolute date that is not a date', 'foo'],
    ])('drops a time range with %s, rather than sending it to Elasticsearch', async (_, from) => {
      const { parse: actualParse } = jest.requireActual('@kbn/datemath').default;
      const mockedParse = jest.mocked(dateMath.parse);
      const fixedParse = mockedParse.getMockImplementation();
      mockedParse.mockImplementation(actualParse);
      mockGetESQLTimeField.mockResolvedValue('@timestamp');

      try {
        await fetchEsqlData(mockSearch, mockHttp, esqlQuery, { from, to: 'now' }, mockSignal);
      } finally {
        mockedParse.mockImplementation(fixedParse);
      }

      const { kibanaQueryContext } = mockEsql.mock.calls[0][0];
      expect(kibanaQueryContext.timeRange).toBeUndefined();
      expect(kibanaQueryContext.timeField).toBeUndefined();
    });
  });

  describe('esqlVariables passthrough', () => {
    it('leaves esqlVariables undefined in the query context when not provided', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);

      const call = mockEsql.mock.calls[0][0];
      expect(call.kibanaQueryContext.esqlVariables).toBeUndefined();
    });

    it('forwards esqlVariables to the query context when provided', async () => {
      const esqlVariables = [
        { key: '?threshold', value: 100, type: ESQLVariableType.VALUES },
        { key: '?env', value: 'production', type: ESQLVariableType.VALUES },
      ];

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        esqlVariables,
      });

      expect(mockEsql).toHaveBeenCalledWith(
        expect.objectContaining({
          kibanaQueryContext: expect.objectContaining({ esqlVariables }),
        }),
        expect.objectContaining({ abortSignal: mockSignal })
      );
    });
  });

  describe('approximation and projectRouting passthrough', () => {
    it('omits approximation from the esql search when not provided', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);

      const call = mockEsql.mock.calls[0][0];
      expect(call).not.toHaveProperty('approximation');
    });

    it('forwards isApproximate: true as approximation', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        isApproximate: true,
      });

      expect(mockEsql).toHaveBeenCalledWith(
        expect.objectContaining({ approximation: true }),
        expect.objectContaining({ abortSignal: mockSignal })
      );
    });

    it('forwards projectRouting when provided', async () => {
      const projectRouting = 'p-abc123' as import('@kbn/es-query').ProjectRouting;

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        projectRouting,
      });

      expect(mockEsql).toHaveBeenCalledWith(
        expect.objectContaining({ projectRouting }),
        expect.objectContaining({ abortSignal: mockSignal })
      );
    });

    it('omits projectRouting from the esql search when not provided', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);

      const call = mockEsql.mock.calls[0][0];
      expect(call).not.toHaveProperty('projectRouting');
    });
  });

  describe('search session', () => {
    it('runs the search in the session it is given', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        searchSessionId: 'session-1',
      });

      expect(mockEsql.mock.calls[0][1]).toMatchObject({ sessionId: 'session-1' });
    });

    describe('relative time range', () => {
      const { parse: actualParse } = jest.requireActual('@kbn/datemath').default;
      const sessionStart = new Date('2024-03-10T12:00:00.000Z');
      const mockedParse = jest.mocked(dateMath.parse);
      const fixedParse = mockedParse.getMockImplementation();

      beforeEach(() => {
        mockedParse.mockImplementation(actualParse);
        mockGetESQLTimeField.mockResolvedValue('@timestamp');
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
        mockedParse.mockImplementation(fixedParse);
      });

      const fetchAt = async (wallClock: string) => {
        jest.setSystemTime(new Date(wallClock));
        await fetchEsqlData(
          mockSearch,
          mockHttp,
          esqlQuery,
          { from: 'now-15m', to: 'now' },
          mockSignal,
          { now: sessionStart }
        );
        return mockEsql.mock.calls[mockEsql.mock.calls.length - 1][0];
      };

      it('resolves it against now, so a restored session sends the same request as the first run', async () => {
        const firstRun = await fetchAt('2024-03-10T12:00:01.000Z');
        const restored = await fetchAt('2024-03-11T09:30:00.000Z');

        expect(firstRun.kibanaQueryContext).toMatchObject({
          timeRange: { from: '2024-03-10T11:45:00.000Z', to: '2024-03-10T12:00:00.000Z' },
          timeField: '@timestamp',
        });
        expect(restored).toEqual(firstRun);
      });
    });
  });

  describe('inspector request adapter', () => {
    it('hands the adapter to the esql search so it records the request', async () => {
      const requestAdapter = new RequestAdapter();

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
      });

      expect(mockEsql).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          abortSignal: mockSignal,
          inspector: expect.objectContaining({ adapter: requestAdapter }),
        })
      );
    });

    it('names the request by the title it is given, else "Data"', async () => {
      const requestAdapter = new RequestAdapter();

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
      });
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
        requestTitle: 'Data (query 2)',
      });

      expect(mockEsql.mock.calls.map(([, options]) => options?.inspector?.title)).toEqual([
        'Data',
        'Data (query 2)',
      ]);
    });

    it("leaves the adapter's earlier requests in place when keepRequests is set", async () => {
      const requestAdapter = new RequestAdapter();
      const resetSpy = jest.spyOn(requestAdapter, 'reset');

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
        keepRequests: true,
      });

      expect(resetSpy).not.toHaveBeenCalled();
    });

    it('describes the request for the Inspect action', async () => {
      const requestAdapter = new RequestAdapter();

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
      });

      expect(mockEsql.mock.calls[0][1].inspector).toEqual({
        adapter: requestAdapter,
        title: 'Data',
        description: 'This request queries Elasticsearch to fetch the data for the custom panel.',
      });
    });

    it('rethrows an abort as it is, so a superseded fetch can be told apart from a failure', async () => {
      const abort = new DOMException('The operation was aborted', 'AbortError');
      mockEsql.mockRejectedValue(abort);

      await expect(
        fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
          requestAdapter: new RequestAdapter(),
        })
      ).rejects.toBe(abort);
    });

    it('does not pass an inspector without an adapter', async () => {
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal);

      expect(mockEsql.mock.calls[0][1]).not.toHaveProperty('inspector');
    });

    it('resets the adapter before each fetch, so refetches do not pile up', async () => {
      const requestAdapter = new RequestAdapter();
      const resetSpy = jest.spyOn(requestAdapter, 'reset');

      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
      });
      await fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
        requestAdapter,
      });

      expect(resetSpy).toHaveBeenCalledTimes(2);
    });

    it('rethrows a failed search', async () => {
      const error = new Error('boom');
      mockEsql.mockRejectedValue(error);

      await expect(
        fetchEsqlData(mockSearch, mockHttp, esqlQuery, undefined, mockSignal, {
          requestAdapter: new RequestAdapter(),
        })
      ).rejects.toBe(error);
    });
  });
});
