/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Filter } from '@kbn/es-query';
import * as Rx from 'rxjs';
import type { Writable } from 'stream';

import { errors as esErrors } from '@elastic/elasticsearch';
import type { IScopedClusterClient, IUiSettingsClient, Logger } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  loggingSystemMock,
  savedObjectsClientMock,
  uiSettingsServiceMock,
} from '@kbn/core/server/mocks';
import type { IKibanaSearchResponse } from '@kbn/search-types';
import type { IScopedSearchClient } from '@kbn/data-plugin/server';
import { dataPluginMock } from '@kbn/data-plugin/server/mocks';
import { CancellationToken } from '@kbn/reporting-common';
import type { ReportingConfigType } from '@kbn/reporting-server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { ESQLVariableType } from '@kbn/esql-types';
import {
  UI_SETTINGS_CSV_QUOTE_VALUES,
  UI_SETTINGS_CSV_SEPARATOR,
  UI_SETTINGS_DATEFORMAT_TZ,
} from '../constants';
import type { JobParamsCsvESQL } from './generate_csv_esql';
import { CsvESQLGenerator } from './generate_csv_esql';
import moment from 'moment';

const createMockJob = (params: JobParamsCsvESQL): JobParamsCsvESQL => ({
  ...params,
});

const mockTaskInstanceFields = { startedAt: null, retryAt: null };

const jobId = 'mock-job-id';

describe('CsvESQLGenerator', () => {
  let mockEsClient: IScopedClusterClient;
  let mockDataClient: IScopedSearchClient;
  let mockConfig: ReportingConfigType['csv'];
  let mockLogger: jest.Mocked<Logger>;
  let uiSettingsClient: IUiSettingsClient;
  let stream: jest.Mocked<Writable>;
  let content: string;

  const getMockRawResponse = (
    esqlResponse: ESQLSearchResponse = {
      columns: [],
      values: [],
    }
  ): ESQLSearchResponse => esqlResponse;

  const mockDataClientSearchDefault = jest
    .fn()
    .mockImplementation((): Rx.Observable<IKibanaSearchResponse<ESQLSearchResponse>> =>
      Rx.of({
        rawResponse: getMockRawResponse(),
      })
    );

  const mockSearchResponse = (response: ESQLSearchResponse) => {
    mockDataClient.search = jest.fn().mockImplementation(() =>
      Rx.of({
        rawResponse: getMockRawResponse(response),
      })
    );
  };

  beforeEach(async () => {
    content = '';
    stream = { write: jest.fn((chunk) => (content += chunk)) } as unknown as typeof stream;
    mockEsClient = elasticsearchServiceMock.createScopedClusterClient();
    mockDataClient = dataPluginMock.createStartContract().search.asScoped({} as any);
    mockDataClient.search = mockDataClientSearchDefault;
    uiSettingsClient = uiSettingsServiceMock
      .createStartContract()
      .asScopedToClient(savedObjectsClientMock.create());
    uiSettingsClient.get = jest.fn().mockImplementation((key): any => {
      switch (key) {
        case UI_SETTINGS_CSV_QUOTE_VALUES:
          return true;
        case UI_SETTINGS_CSV_SEPARATOR:
          return ',';
        case UI_SETTINGS_DATEFORMAT_TZ:
          return 'Browser';
      }
    });

    mockConfig = {
      checkForFormulas: true,
      escapeFormulaValues: true,
      maxSizeBytes: 180000,
      useByteOrderMarkEncoding: false,
      scroll: { size: 500, duration: '30s', strategy: 'pit' },
      maxConcurrentShardRequests: 5,
      maxRows: 500,
    };

    mockLogger = loggingSystemMock.createLogger();
  });

  it('formats an empty search result to CSV content', async () => {
    const generateCsv = new CsvESQLGenerator(
      createMockJob({ query: { esql: '' }, columns: ['date', 'ip', 'message'] }),
      mockConfig,
      mockTaskInstanceFields,
      {
        es: mockEsClient,
        data: mockDataClient,
        uiSettings: uiSettingsClient,
      },
      new CancellationToken(),
      mockLogger,
      stream,
      jobId
    );
    const csvResult = await generateCsv.generateData();
    expect(content).toMatchInlineSnapshot(`
      "
      "
    `);
    expect(csvResult.csv_contains_formulas).toBe(false);
  });

  it('formats a search result to CSV content', async () => {
    mockSearchResponse({
      columns: [
        { name: 'date', type: 'date' },
        { name: 'ip', type: 'ip' },
        { name: 'message', type: 'string' },
        { name: 'geo.coordinates', type: 'geo_point' },
      ],
      values: [['2020-12-31T00:14:28.000Z', '110.135.176.89', 'This is a great message!', null]],
    });

    const generateCsv = new CsvESQLGenerator(
      createMockJob({ query: { esql: '' } }),
      mockConfig,
      mockTaskInstanceFields,
      {
        es: mockEsClient,
        data: mockDataClient,
        uiSettings: uiSettingsClient,
      },
      new CancellationToken(),
      mockLogger,
      stream,
      jobId
    );
    const csvResult = await generateCsv.generateData();
    expect(content).toMatchInlineSnapshot(`
      "date,ip,message,\\"geo.coordinates\\"
      \\"2020-12-31T00:14:28.000Z\\",\\"110.135.176.89\\",\\"This is a great message!\\",
      "
    `);
    expect(csvResult.csv_contains_formulas).toBe(false);
  });

  it('calculates the bytes of the content', async () => {
    mockSearchResponse({
      columns: [{ name: 'message', type: 'string' }],
      values: Array(100).fill(['This is a great message!']),
    });

    const generateCsv = new CsvESQLGenerator(
      createMockJob({ query: { esql: '' } }),
      mockConfig,
      mockTaskInstanceFields,
      {
        es: mockEsClient,
        data: mockDataClient,
        uiSettings: uiSettingsClient,
      },
      new CancellationToken(),
      mockLogger,
      stream,
      jobId
    );
    const csvResult = await generateCsv.generateData();
    expect(csvResult.max_size_reached).toBe(false);
    expect(csvResult.warnings).toEqual([]);
  });

  it('warns if max size was reached', async () => {
    const TEST_MAX_SIZE = 50;
    mockConfig = {
      ...mockConfig,
      maxSizeBytes: TEST_MAX_SIZE,
    };

    mockSearchResponse({
      columns: [{ name: 'message', type: 'string' }],
      values: Array(100).fill(['This is a great message!']),
    });

    const generateCsv = new CsvESQLGenerator(
      createMockJob({ query: { esql: '' } }),
      mockConfig,
      mockTaskInstanceFields,
      {
        es: mockEsClient,
        data: mockDataClient,
        uiSettings: uiSettingsClient,
      },
      new CancellationToken(),
      mockLogger,
      stream,
      jobId
    );
    const csvResult = await generateCsv.generateData();
    expect(csvResult.max_size_reached).toBe(true);
    expect(csvResult.warnings).toEqual([]);
    expect(content).toMatchInlineSnapshot(`
      "message
      \\"This is a great message!\\"
      "
    `);
  });

  describe('"auto" scroll duration config', () => {
    const getTaskInstanceFields = (intervalFromNow: { seconds: number }) => {
      const now = new Date(Date.now());
      return { startedAt: now, retryAt: moment(now).add(intervalFromNow).toDate() };
    };

    let mockConfigWithAutoScrollDuration: ReportingConfigType['csv'];
    let mockDataClientSearchFn: jest.MockedFunction<IScopedSearchClient['search']>;

    beforeEach(() => {
      mockConfigWithAutoScrollDuration = {
        ...mockConfig,
        scroll: {
          ...mockConfig.scroll,
          duration: 'auto',
        },
      };

      mockDataClientSearchFn = jest.fn();

      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.clearAllTimers();
      jest.useRealTimers();

      mockDataClientSearchFn.mockRestore();
    });

    it('csv gets generated if search resolves without errors before the computed timeout value passed to the search data client elapses', async () => {
      const timeFromNowInMs = 4 * 60 * 1000;

      const taskInstanceFields = getTaskInstanceFields({
        seconds: timeFromNowInMs / 1000,
      });

      mockDataClientSearchFn.mockImplementation((_, options) => {
        const getSearchResult = () => {
          const queuedAt = Date.now();

          return new Promise<IKibanaSearchResponse<ReturnType<typeof getMockRawResponse>>>(
            (resolve, reject) => {
              setTimeout(() => {
                if (
                  new Date(Date.now()).getTime() - new Date(queuedAt).getTime() >
                  Number((options?.transport?.requestTimeout! as string).replace(/ms/, ''))
                ) {
                  reject(
                    new esErrors.ResponseError({ statusCode: 408, meta: {} as any, warnings: [] })
                  );
                } else {
                  resolve({
                    rawResponse: getMockRawResponse({
                      columns: [{ name: 'message', type: 'string' }],
                      values: Array(100).fill(['This is a great message!']),
                    }),
                  });
                }
              }, timeFromNowInMs / 4);
            }
          );
        };

        return Rx.defer(getSearchResult);
      });

      const generateCsvPromise = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' } }),
        mockConfigWithAutoScrollDuration,
        taskInstanceFields,
        {
          es: mockEsClient,
          data: {
            ...mockDataClient,
            search: mockDataClientSearchFn,
          },
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      ).generateData();

      await jest.advanceTimersByTimeAsync(timeFromNowInMs);

      expect(await generateCsvPromise).toEqual(
        expect.objectContaining({
          warnings: [],
        })
      );

      expect(mockDataClientSearchFn).toHaveBeenCalledWith(
        { params: { filter: undefined, locale: 'en', query: '', time_zone: 'America/New_York' } },
        {
          strategy: 'esql',
          transport: {
            requestTimeout: `${timeFromNowInMs}ms`,
          },
          abortSignal: expect.any(AbortSignal),
        }
      );
    });

    it('csv generation errors if search request does not resolve before the computed timeout value passed to the search data client elapses', async () => {
      const timeFromNowInMs = 4 * 60 * 1000;

      const taskInstanceFields = getTaskInstanceFields({
        seconds: timeFromNowInMs / 1000,
      });

      const requestDuration = timeFromNowInMs + 1000;

      mockDataClientSearchFn.mockImplementation((_, options) => {
        const getSearchResult = () => {
          const queuedAt = Date.now();

          return new Promise<IKibanaSearchResponse<ReturnType<typeof getMockRawResponse>>>(
            (resolve, reject) => {
              setTimeout(() => {
                if (
                  new Date(Date.now()).getTime() - new Date(queuedAt).getTime() >
                  Number((options?.transport?.requestTimeout! as string).replace(/ms/, ''))
                ) {
                  reject(
                    new esErrors.ResponseError({ statusCode: 408, meta: {} as any, warnings: [] })
                  );
                } else {
                  resolve({
                    rawResponse: getMockRawResponse({
                      columns: [{ name: 'message', type: 'string' }],
                      values: Array(100).fill(['This is a great message!']),
                    }),
                  });
                }
              }, requestDuration);
            }
          );
        };

        return Rx.defer(getSearchResult);
      });

      const generateCsvPromise = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' } }),
        mockConfigWithAutoScrollDuration,
        taskInstanceFields,
        {
          es: mockEsClient,
          data: {
            ...mockDataClient,
            search: mockDataClientSearchFn,
          },
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      ).generateData();

      await jest.advanceTimersByTimeAsync(requestDuration);

      expect(await generateCsvPromise).toEqual(
        expect.objectContaining({
          warnings: expect.arrayContaining([
            expect.stringContaining('Received a 408 response from Elasticsearch'),
          ]),
        })
      );

      expect(mockDataClientSearchFn).toHaveBeenCalledWith(
        { params: { filter: undefined, locale: 'en', query: '', time_zone: 'America/New_York' } },
        {
          strategy: 'esql',
          transport: {
            requestTimeout: `${timeFromNowInMs}ms`,
          },
          abortSignal: expect.any(AbortSignal),
        }
      );
    });
  });

  describe('jobParams', () => {
    it('uses columns to select columns', async () => {
      mockSearchResponse({
        columns: [
          { name: 'date', type: 'date' },
          { name: 'ip', type: 'ip' },
          { name: 'message', type: 'string' },
        ],
        values: [['2020-12-31T00:14:28.000Z', '110.135.176.89', 'This is a great message!']],
      });

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' }, columns: ['message', 'date', 'something else'] }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(content).toMatchInlineSnapshot(`
        "message,date
        \\"This is a great message!\\",\\"2020-12-31T00:14:28.000Z\\"
        "
      `);
    });

    it('passes filters to the query', async () => {
      const query = { esql: 'from kibana_sample_data_logs | limit 10' };
      const filters = [
        {
          meta: {},
          query: {
            range: {
              '@timestamp': { format: 'strict_date_optional_time', gte: 'now-15m', lte: 'now' },
            },
          },
        },
      ];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, filters }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        {
          params: {
            filter: {
              bool: {
                filter: [
                  {
                    range: {
                      '@timestamp': {
                        format: 'strict_date_optional_time',
                        gte: 'now-15m',
                        lte: 'now',
                      },
                    },
                  },
                ],
                must: [],
                must_not: [],
                should: [],
              },
            },
            locale: 'en',
            query: 'from kibana_sample_data_logs | limit 10\n| LIMIT 500',
            time_zone: 'America/New_York',
          },
        },
        {
          strategy: 'esql',
          transport: {
            requestTimeout: '30s',
          },
          abortSignal: expect.any(AbortSignal),
        }
      );
    });

    it('applies the filters on columns created by the query to the query, and not to the filter', async () => {
      const query = {
        esql: 'from kibana_sample_data_logs | eval size = 1 | stats c = count(*) by size',
      };
      const filters: Filter[] = [
        {
          meta: { kind: 'esql', key: 'size', type: 'phrase', params: { query: 1 } },
          query: { match_phrase: { size: 1 } },
        },
      ];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, filters }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        {
          params: expect.objectContaining({
            query: `${query.esql}\n| WHERE MV_INTERSECTS(TO_DOUBLE(\`size\`), TO_DOUBLE([1]))\n| LIMIT 500`,
            filter: { bool: { filter: [], must: [], must_not: [], should: [] } },
          }),
        },
        expect.anything()
      );
    });

    it('passes params to the query', async () => {
      const query = {
        esql: 'FROM custom-metrics-without-timestamp | WHERE event.ingested >= ?_tstart AND event.ingested <= ?_tend',
      };
      const filters = [
        {
          meta: {},
          query: {
            range: {
              'event.ingested': { format: 'strict_date_optional_time', gte: 'now-15m', lte: 'now' },
            },
          },
        },
      ];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, filters }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        {
          params: {
            filter: {
              bool: {
                filter: [
                  {
                    range: {
                      'event.ingested': {
                        format: 'strict_date_optional_time',
                        gte: 'now-15m',
                        lte: 'now',
                      },
                    },
                  },
                ],
                must: [],
                must_not: [],
                should: [],
              },
            },
            params: expect.arrayContaining([
              expect.objectContaining({
                _tstart: expect.any(String),
              }),
              expect.objectContaining({
                _tend: expect.any(String),
              }),
            ]),
            locale: 'en',
            query: `${query.esql}\n| LIMIT 500`,
            time_zone: 'America/New_York',
          },
        },
        {
          strategy: 'esql',
          transport: {
            requestTimeout: '30s',
          },
          abortSignal: expect.any(AbortSignal),
        }
      );
    });

    it('passes params to the query when only the job names the time field', async () => {
      const query = {
        esql: 'FROM kibana_sample_data_logs | STATS count = COUNT() BY bucket = TBUCKET(100, ?_tstart, ?_tend)',
      };
      // The event.ingested range must be ignored, proving the job's time field picks the range
      const filters = [
        {
          meta: {},
          query: {
            range: {
              'event.ingested': {
                format: 'strict_date_optional_time',
                gte: '2025-06-01T00:00:00.000Z',
                lte: '2025-06-02T00:00:00.000Z',
              },
            },
          },
        },
        {
          meta: {},
          query: {
            range: {
              '@timestamp': {
                format: 'strict_date_optional_time',
                gte: '2026-01-01T00:00:00.000Z',
                lte: '2026-01-02T00:00:00.000Z',
              },
            },
          },
        },
      ];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, filters, timeFieldName: '@timestamp' }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        {
          params: expect.objectContaining({
            params: [
              { _tstart: '2026-01-01T00:00:00.000Z' },
              { _tend: '2026-01-02T00:00:00.000Z' },
            ],
          }),
        },
        expect.anything()
      );
    });

    it('passes user-defined variable params to the query', async () => {
      const query = {
        esql: 'FROM test_csv_tokens | WHERE TO_STRING(crew.id) == TO_STRING(?crew_id)',
      };
      const esqlVariables = [{ key: 'crew_id', value: '123', type: 'values' as any }];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, esqlVariables }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            query: `${query.esql}\n| LIMIT 500`,
            params: expect.arrayContaining([expect.objectContaining({ crew_id: '123' })]),
          }),
        }),
        expect.any(Object)
      );
    });

    it('rewrites field variables (?field → ??field) and passes them as params', async () => {
      const query = {
        esql: 'FROM test_csv_tokens | STATS COUNT(*) BY ?breakdown_field',
      };
      const esqlVariables = [
        { key: 'breakdown_field', value: 'bytes', type: ESQLVariableType.FIELDS },
      ];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, esqlVariables }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            // identifier-type variables must be sent to ES with the ?? prefix
            query: 'FROM test_csv_tokens | STATS COUNT(*) BY ??breakdown_field\n| LIMIT 500',
            params: expect.arrayContaining([expect.objectContaining({ breakdown_field: 'bytes' })]),
          }),
        }),
        expect.any(Object)
      );
    });

    it('passes both time params and user variable params together', async () => {
      const query = {
        esql: 'FROM test | WHERE @timestamp >= ?_tstart AND TO_STRING(crew.id) == ?crew_id',
      };
      const filters = [
        {
          meta: {},
          query: {
            range: {
              '@timestamp': {
                format: 'strict_date_optional_time',
                gte: 'now-15m',
                lte: 'now',
              },
            },
          },
        },
      ];
      const esqlVariables = [{ key: 'crew_id', value: 'abc', type: 'values' as any }];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, filters, esqlVariables }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            params: expect.arrayContaining([
              expect.objectContaining({ _tstart: expect.any(String) }),
              expect.objectContaining({ crew_id: 'abc' }),
            ]),
          }),
        }),
        expect.any(Object)
      );
    });

    it('adds maxRows limit to the query', async () => {
      const query = {
        esql: 'FROM custom-metrics',
      };

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      await generateCsv.generateData();

      expect(mockDataClient.search).toHaveBeenCalledWith(
        {
          params: {
            filter: undefined,
            locale: 'en',
            query: 'FROM custom-metrics\n| LIMIT 500',
            time_zone: 'America/New_York',
          },
        },
        {
          strategy: 'esql',
          transport: {
            requestTimeout: '30s',
          },
          abortSignal: expect.any(AbortSignal),
        }
      );
    });
  });

  describe('formulas', () => {
    const TEST_FORMULA = '=SUM(A1:A2)';

    it(`escapes formula values in a cell, doesn't warn the csv contains formulas`, async () => {
      mockSearchResponse({
        columns: [{ name: 'message', type: 'string' }],
        values: [[TEST_FORMULA]],
      });

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' } }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );

      const csvResult = await generateCsv.generateData();

      expect(content).toMatchInlineSnapshot(`
        "message
        \\"'=SUM(A1:A2)\\"
        "
      `);
      expect(csvResult.csv_contains_formulas).toBe(false);
    });

    it(`escapes formula values in a header, doesn't warn the csv contains formulas`, async () => {
      mockSearchResponse({
        columns: [{ name: TEST_FORMULA, type: 'string' }],
        values: [['This is great data']],
      });

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' } }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );

      const csvResult = await generateCsv.generateData();

      expect(content).toMatchInlineSnapshot(`
        "\\"'=SUM(A1:A2)\\"
        \\"This is great data\\"
        "
      `);
      expect(csvResult.csv_contains_formulas).toBe(false);
    });

    it('can check for formulas, without escaping them', async () => {
      mockConfig = {
        checkForFormulas: true,
        escapeFormulaValues: false,
        maxSizeBytes: 180000,
        useByteOrderMarkEncoding: false,
        scroll: { size: 500, duration: '30s', strategy: 'pit' },
        maxConcurrentShardRequests: 5,
        maxRows: 500,
      };
      mockSearchResponse({
        columns: [{ name: 'message', type: 'string' }],
        values: [[TEST_FORMULA]],
      });

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' } }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );

      const csvResult = await generateCsv.generateData();

      expect(content).toMatchInlineSnapshot(`
        "message
        \\"=SUM(A1:A2)\\"
        "
      `);
      expect(csvResult.csv_contains_formulas).toBe(true);
    });
  });

  it('handles unknown errors', async () => {
    mockDataClient.search = jest.fn().mockImplementation(() => {
      throw new Error('An unknown error');
    });
    const generateCsv = new CsvESQLGenerator(
      createMockJob({ query: { esql: '' } }),
      mockConfig,
      mockTaskInstanceFields,
      {
        es: mockEsClient,
        data: mockDataClient,
        uiSettings: uiSettingsClient,
      },
      new CancellationToken(),
      mockLogger,
      stream,
      jobId
    );
    await expect(generateCsv.generateData()).resolves.toMatchInlineSnapshot(`
      Object {
        "content_type": "text/csv",
        "csv_contains_formulas": false,
        "error_code": undefined,
        "max_size_reached": false,
        "metrics": Object {
          "csv": Object {
            "rows": 0,
          },
        },
        "warnings": Array [
          "Encountered an unknown error: An unknown error",
        ],
      }
    `);
  });

  it('tells the user to export less data when the Elasticsearch response is too large', async () => {
    mockDataClient.search = jest.fn().mockImplementation(() => {
      // what the search strategy rethrows for the `RequestAbortedError` of the Elasticsearch client
      throw new Error(
        'The content length (104867454) is bigger than the maximum allowed string (104857600)'
      );
    });
    const generateCsv = new CsvESQLGenerator(
      createMockJob({ query: { esql: '' } }),
      mockConfig,
      mockTaskInstanceFields,
      {
        es: mockEsClient,
        data: mockDataClient,
        uiSettings: uiSettingsClient,
      },
      new CancellationToken(),
      mockLogger,
      stream,
      jobId
    );

    const { warnings } = await generateCsv.generateData();

    expect(warnings).toEqual([
      'The data returned by Elasticsearch is too large to export. Try narrowing your search with filters or use a smaller time range.',
    ]);
    expect(mockLogger.error).not.toHaveBeenCalled();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'The content length (104867454) is bigger than the maximum allowed string (104857600)',
      { tags: [jobId] }
    );
  });

  describe('error codes', () => {
    it('returns the expected error code when authentication expires', async () => {
      mockDataClient.search = jest.fn().mockImplementation(() => {
        throw new esErrors.ResponseError({ statusCode: 403, meta: {} as any, warnings: [] });
      });

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query: { esql: '' } }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );

      const { error_code: errorCode, warnings } = await generateCsv.generateData();
      expect(errorCode).toBe('authentication_expired_error');
      expect(warnings).toMatchInlineSnapshot(`
        Array [
          "This report contains partial CSV results because the authentication token expired. Export a smaller amount of data or increase the timeout of the authentication token.",
        ]
      `);

      expect(mockLogger.error.mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            [ResponseError: Response Error],
            Object {
              "tags": Array [
                "mock-job-id",
              ],
            },
          ],
        ]
      `);
    });
  });

  describe('forceNow anchors _tstart/_tend for scheduled reports', () => {
    it('resolves relative date math filters to forceNow-anchored absolute times for _tstart/_tend', async () => {
      const forceNow = '2025-06-18T06:00:00.000Z';
      const query = {
        esql: 'FROM custom-metrics | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend',
      };
      // Relative filter — as stored in a scheduled report payload.
      // Uses meta: {} to match buildEsQuery expectations in the test mock environment.
      const filters = [
        {
          meta: {},
          query: {
            range: {
              '@timestamp': {
                format: 'strict_date_optional_time',
                gte: 'now-1h',
                lte: 'now',
              },
            },
          },
        },
      ];

      const generateCsv = new CsvESQLGenerator(
        createMockJob({ query, filters, forceNow, timeFieldName: '@timestamp' }),
        mockConfig,
        mockTaskInstanceFields,
        {
          es: mockEsClient,
          data: mockDataClient,
          uiSettings: uiSettingsClient,
        },
        new CancellationToken(),
        mockLogger,
        stream,
        jobId
      );
      (mockDataClient.search as jest.Mock).mockClear();
      await generateCsv.generateData();

      const callArgs = (mockDataClient.search as jest.Mock).mock.calls[0][0];
      const searchParams = callArgs.params;

      // The ES range filter should have resolved, absolute times anchored to forceNow
      const rangeFilter = searchParams.filter.bool.filter[0].range['@timestamp'];
      expect(rangeFilter.gte).toBe('2025-06-18T05:00:00.000Z'); // forceNow - 1h
      expect(rangeFilter.lte).toBe(forceNow); // forceNow exactly (roundUp on 'now')

      // The _tstart/_tend named params should also use the forceNow-resolved values
      // (they come from extractTimeRange on the already-resolved currentFilters)
      const tstart = searchParams.params.find((p: Record<string, string>) => '_tstart' in p);
      const tend = searchParams.params.find((p: Record<string, string>) => '_tend' in p);
      expect(tstart._tstart).toBe('2025-06-18T05:00:00.000Z');
      expect(tend._tend).toBe(forceNow);
    });
  });
});
