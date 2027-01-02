/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { randomUUID } from 'node:crypto';
import Papa from 'papaparse';
import rison from '@kbn/rison';
import { apiTest, tags, type ApiClientFixture, type RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { DISCOVER_APP_LOCATOR } from '../../../../../common/app_locator';
import { BASE_HEADERS } from '../fixtures/constants';

const REPORT_GENERATION_TIMEOUT = 120_000;
const AD_HOC_DATA_VIEW_ID = 'csv-parity-ad-hoc';
const RUNTIME_DATA_VIEW_ID = 'csv-parity-runtime';

const day = (n: number) => `2024-01-0${n}T00:00:00.000Z`;
const absoluteTimeRange = { from: day(2), to: day(5) };
const field = (name: string) => ({ field: name, include_unmapped: true });
const asc = (name: string) => ({ [name]: { order: 'asc', unmapped_type: 'boolean' } });
const desc = (name: string) => ({ [name]: { order: 'desc', unmapped_type: 'boolean' } });

/**
 * Discover exports used to go through csv_searchsource, with the search source built in the browser, and now go
 * through csv_v2, with the search described by the Discover locator and resolved on the server. For the same Discover
 * state, both have to produce the same CSV.
 */
// Failing: See https://github.com/elastic/kibana/issues/312422
apiTest.describe.skip(
  'Discover CSV export: csv_searchsource and csv_v2 output parity',
  { tag: tags.deploymentAgnostic },
  () => {
    apiTest.setTimeout(REPORT_GENERATION_TIMEOUT * 2 + 30_000);

    const suiteId = randomUUID();
    const indexName = `logstash-scout-csv-parity-${suiteId}`;
    // a saved object of the shared space, so it can not be shared with other runs of the suite
    const SAVED_DATA_VIEW_ID = `csv-parity-saved-${suiteId}`;
    const reportIds: string[] = [];
    let esqlSessionId: string | undefined;
    let credentials: RoleApiCredentials;
    let headers: Record<string, string>;
    let kibanaVersion: string;

    const dataViewSpec = { id: AD_HOC_DATA_VIEW_ID, title: indexName, timeFieldName: '@timestamp' };
    const runtimeDataViewSpec = {
      id: RUNTIME_DATA_VIEW_ID,
      title: indexName,
      timeFieldName: '@timestamp',
      runtimeFieldMap: {
        service_upper: {
          type: 'keyword',
          script: { source: "emit(doc['service'].value.toUpperCase())" },
        },
      },
    };

    const rangeFilter = (dataViewId: string, from: string, to: string) => ({
      meta: { index: dataViewId, params: {} },
      query: {
        range: { '@timestamp': { gte: from, lte: to, format: 'strict_date_optional_time' } },
      },
    });
    const excludeSearchServiceFilter = (dataViewId: string) => ({
      meta: {
        index: dataViewId,
        negate: true,
        key: 'service',
        params: { query: 'search' },
        type: 'phrase',
      },
      query: { match_phrase: { service: 'search' } },
    });

    const excludeMessageFilter = (dataViewId: string, message: string) => ({
      meta: {
        index: dataViewId,
        negate: true,
        key: 'message',
        params: { query: message },
        type: 'phrase',
      },
      query: { match_phrase: { message } },
    });
    // What the dashboard panel sends for the query of the dashboard when the panel has a query of its own: the DSL
    // of `service:checkout`, as a custom filter, because the locator params only have room for one query
    const dashboardQueryAsFilter = (dataViewId: string) => ({
      meta: { index: dataViewId, type: 'custom', disabled: false, negate: false, alias: null },
      bool: {
        must: [],
        filter: [
          { bool: { should: [{ match: { service: 'checkout' } }], minimum_should_match: 1 } },
        ],
        should: [],
        must_not: [],
      },
    });

    // The dashboard panel sends all the filters of the dashboard, so the disabled ones are in the params too
    const disabledExcludeMessageFilter = (dataViewId: string, message: string) => ({
      ...excludeMessageFilter(dataViewId, message),
      meta: { ...excludeMessageFilter(dataViewId, message).meta, disabled: true },
    });
    const checkoutServiceCustomFilter = (dataViewId: string) => ({
      meta: { index: dataViewId, type: 'custom', disabled: false, negate: false, alias: null },
      query: { bool: { filter: [{ term: { service: 'checkout' } }] } },
    });
    const messageExistsFilter = (dataViewId: string) => ({
      meta: { index: dataViewId, type: 'exists', key: 'message', disabled: false, negate: false },
      query: { exists: { field: 'message' } },
    });

    apiTest.beforeAll(async ({ esClient, kbnClient, requestAuth }) => {
      credentials = await requestAuth.getApiKeyForPrivilegedUser();
      headers = { ...BASE_HEADERS, ...credentials.apiKeyHeader };
      kibanaVersion = (await kbnClient.status.get()).version.number;

      await esClient.indices.create({
        index: indexName,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            service: { type: 'keyword' },
            message: { type: 'keyword' },
            bytes: { type: 'long' },
          },
        },
      });
      const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
      await esClient.bulk({
        index: indexName,
        refresh: 'wait_for',
        operations: [
          ...[
            [1, 'checkout', 'a', 10],
            [2, 'search', 'b', 20],
            [3, 'checkout', 'c', 30],
            [4, 'checkout', 'd', 40],
            [5, 'search', 'e', 50],
          ].flatMap(([d, service, message, bytes]) => [
            { index: {} },
            { '@timestamp': day(d as number), service, message, bytes },
          ]),
          // for the relative time range: one document inside of the last hour and one outside
          { index: {} },
          { '@timestamp': minutesAgo(10), service: 'relative', message: 'recent', bytes: 1 },
          { index: {} },
          { '@timestamp': minutesAgo(180), service: 'relative', message: 'old', bytes: 1 },
        ],
      });
      await kbnClient.savedObjects.create({
        type: 'index-pattern',
        id: SAVED_DATA_VIEW_ID,
        overwrite: true,
        attributes: { title: indexName, timeFieldName: '@timestamp' },
      });
    });

    apiTest.afterAll(async ({ apiClient, esClient, kbnClient }) => {
      if (esqlSessionId) {
        await kbnClient.savedObjects.delete({ type: 'search', id: esqlSessionId });
      }
      await kbnClient.savedObjects.delete({ type: 'index-pattern', id: SAVED_DATA_VIEW_ID });
      await esClient.indices.delete({ index: indexName, ignore_unavailable: true });
      for (const id of reportIds) {
        await apiClient.delete(`/api/reporting/jobs/delete/${id}`, { headers });
      }
    });

    const exportCsv = async (
      apiClient: ApiClientFixture,
      reportType: 'csv_searchsource' | 'csv_v2',
      jobParams: Record<string, unknown>
    ) => {
      const generated = await apiClient.post(`/api/reporting/generate/${reportType}`, {
        headers,
        body: {
          jobParams: rison.encode({
            browserTimezone: 'UTC',
            title: 'CSV parity',
            version: kibanaVersion,
            objectType: 'search',
            ...jobParams,
          }),
        },
      });
      expect(generated).toHaveStatusCode(200);
      reportIds.push(generated.body.job.id);
      const downloadPath = generated.body.path;

      await expect
        .poll(
          async () => {
            const response = await apiClient.get(downloadPath, { headers, responseType: 'text' });
            return response.statusCode;
          },
          { timeout: REPORT_GENERATION_TIMEOUT, intervals: [1000] }
        )
        .toBe(200);

      const download = await apiClient.get<string>(downloadPath, {
        headers,
        responseType: 'text',
      });
      expect(download).toHaveStatusCode(200);
      return download.body;
    };

    const parse = (csv: string) => {
      const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: true });
      expect(parsed.errors).toStrictEqual([]);
      return parsed.data;
    };

    interface ParityCase {
      name: string;
      /** What csv_searchsource receives: the columns and the search source built by Discover in the browser */
      searchSource: { columns?: string[]; searchSource: Record<string, unknown> };
      /** What csv_v2 receives: the params of the Discover locator for the same state of Discover */
      locatorParams: Record<string, unknown>;
      expected: string[][];
    }

    const cases: ParityCase[] = [
      {
        name: 'columns, sort, query and absolute time range on an ad hoc data view',
        searchSource: {
          columns: ['@timestamp', 'service', 'message'],
          searchSource: {
            index: dataViewSpec,
            query: { language: 'kuery', query: 'service:checkout' },
            filter: [
              rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
            ],
            sort: [desc('message')],
            fields: ['@timestamp', 'service', 'message'].map(field),
          },
        },
        locatorParams: {
          dataViewSpec,
          // Discover sends the columns without the time field, the server adds it
          columns: ['service', 'message'],
          sort: [['message', 'desc']],
          query: { language: 'kuery', query: 'service:checkout' },
          timeRange: absoluteTimeRange,
        },
        expected: [
          ['@timestamp', 'service', 'message'],
          ['Jan 4, 2024 @ 00:00:00.000', 'checkout', 'd'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout', 'c'],
        ],
      },
      {
        name: 'filters, with a negated pill, on an ad hoc data view',
        searchSource: {
          columns: ['@timestamp', 'service', 'bytes'],
          searchSource: {
            index: dataViewSpec,
            query: { language: 'kuery', query: '' },
            filter: [
              rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
              excludeSearchServiceFilter(AD_HOC_DATA_VIEW_ID),
            ],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'service', 'bytes'].map(field),
          },
        },
        locatorParams: {
          dataViewSpec,
          columns: ['service', 'bytes'],
          sort: [['@timestamp', 'asc']],
          query: { language: 'kuery', query: '' },
          filters: [excludeSearchServiceFilter(AD_HOC_DATA_VIEW_ID)],
          timeRange: absoluteTimeRange,
        },
        expected: [
          ['@timestamp', 'service', 'bytes'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout', '30'],
          ['Jan 4, 2024 @ 00:00:00.000', 'checkout', '40'],
        ],
      },
      {
        name: 'a runtime field of an ad hoc data view as a column',
        searchSource: {
          columns: ['@timestamp', 'service_upper', 'message'],
          searchSource: {
            index: runtimeDataViewSpec,
            query: { language: 'kuery', query: '' },
            filter: [
              rangeFilter(RUNTIME_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
            ],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'service_upper', 'message'].map(field),
          },
        },
        locatorParams: {
          dataViewSpec: runtimeDataViewSpec,
          columns: ['service_upper', 'message'],
          sort: [['@timestamp', 'asc']],
          query: { language: 'kuery', query: '' },
          timeRange: absoluteTimeRange,
        },
        expected: [
          ['@timestamp', 'service_upper', 'message'],
          ['Jan 2, 2024 @ 00:00:00.000', 'SEARCH', 'b'],
          ['Jan 3, 2024 @ 00:00:00.000', 'CHECKOUT', 'c'],
          ['Jan 4, 2024 @ 00:00:00.000', 'CHECKOUT', 'd'],
          ['Jan 5, 2024 @ 00:00:00.000', 'SEARCH', 'e'],
        ],
      },
      {
        name: 'a saved data view',
        searchSource: {
          columns: ['@timestamp', 'service'],
          searchSource: {
            index: SAVED_DATA_VIEW_ID,
            query: { language: 'kuery', query: '' },
            filter: [rangeFilter(SAVED_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to)],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'service'].map(field),
          },
        },
        locatorParams: {
          dataViewId: SAVED_DATA_VIEW_ID,
          columns: ['service'],
          sort: [['@timestamp', 'asc']],
          query: { language: 'kuery', query: '' },
          timeRange: absoluteTimeRange,
        },
        expected: [
          ['@timestamp', 'service'],
          ['Jan 2, 2024 @ 00:00:00.000', 'search'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout'],
          ['Jan 4, 2024 @ 00:00:00.000', 'checkout'],
          ['Jan 5, 2024 @ 00:00:00.000', 'search'],
        ],
      },
      {
        name: 'a relative time range, resolved when the report runs',
        searchSource: {
          columns: ['@timestamp', 'message'],
          searchSource: {
            index: dataViewSpec,
            query: { language: 'kuery', query: 'service:relative' },
            filter: [rangeFilter(AD_HOC_DATA_VIEW_ID, 'now-1h', 'now')],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'message'].map(field),
          },
        },
        locatorParams: {
          dataViewSpec,
          columns: ['message'],
          sort: [['@timestamp', 'asc']],
          query: { language: 'kuery', query: 'service:relative' },
          timeRange: { from: 'now-1h', to: 'now' },
        },
        // the timestamp depends on when the test runs, so only the message is compared below
        expected: [
          ['@timestamp', 'message'],
          ['*', 'recent'],
        ],
      },
      {
        // The search source of a dashboard panel has the filters and query of the dashboard, and the time range
        // of the panel, in its parent. The panel action sends them to csv_v2 as filters, and as a query when the
        // panel does not have one.
        name: 'a dashboard panel with a query and filters of its own, and the query and filters of the dashboard',
        searchSource: {
          columns: ['@timestamp', 'service', 'message'],
          searchSource: {
            index: dataViewSpec,
            query: { language: 'kuery', query: 'bytes >= 20' },
            filter: [excludeMessageFilter(AD_HOC_DATA_VIEW_ID, 'e')],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'service', 'message'].map(field),
            parent: {
              query: { language: 'kuery', query: 'service:checkout' },
              filter: [
                rangeFilter(AD_HOC_DATA_VIEW_ID, day(1), day(5)),
                excludeMessageFilter(AD_HOC_DATA_VIEW_ID, 'd'),
              ],
            },
          },
        },
        locatorParams: {
          dataViewSpec,
          columns: ['service', 'message'],
          sort: [['@timestamp', 'asc']],
          query: { language: 'kuery', query: 'bytes >= 20' },
          filters: [
            rangeFilter(AD_HOC_DATA_VIEW_ID, day(1), day(5)),
            excludeMessageFilter(AD_HOC_DATA_VIEW_ID, 'd'),
            excludeMessageFilter(AD_HOC_DATA_VIEW_ID, 'e'),
            dashboardQueryAsFilter(AD_HOC_DATA_VIEW_ID),
          ],
        },
        expected: [
          ['@timestamp', 'service', 'message'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout', 'c'],
        ],
      },
      {
        name: 'a dashboard panel without a query, which exports the query of the dashboard',
        searchSource: {
          columns: ['@timestamp', 'service', 'message'],
          searchSource: {
            index: dataViewSpec,
            query: { language: 'kuery', query: '' },
            filter: [],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'service', 'message'].map(field),
            parent: {
              query: { language: 'kuery', query: 'service:checkout' },
              filter: [
                rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
              ],
            },
          },
        },
        locatorParams: {
          dataViewSpec,
          columns: ['service', 'message'],
          sort: [['@timestamp', 'asc']],
          query: { language: 'kuery', query: 'service:checkout' },
          filters: [rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to)],
        },
        expected: [
          ['@timestamp', 'service', 'message'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout', 'c'],
          ['Jan 4, 2024 @ 00:00:00.000', 'checkout', 'd'],
        ],
      },
      {
        name: 'filters of a dashboard: a disabled one, a custom one and an exists one',
        searchSource: {
          columns: ['@timestamp', 'service', 'message'],
          searchSource: {
            index: dataViewSpec,
            query: { language: 'kuery', query: '' },
            filter: [],
            sort: [asc('@timestamp')],
            fields: ['@timestamp', 'service', 'message'].map(field),
            parent: {
              filter: [
                rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
                disabledExcludeMessageFilter(AD_HOC_DATA_VIEW_ID, 'c'),
                checkoutServiceCustomFilter(AD_HOC_DATA_VIEW_ID),
                messageExistsFilter(AD_HOC_DATA_VIEW_ID),
              ],
            },
          },
        },
        locatorParams: {
          dataViewSpec,
          columns: ['service', 'message'],
          sort: [['@timestamp', 'asc']],
          filters: [
            rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
            disabledExcludeMessageFilter(AD_HOC_DATA_VIEW_ID, 'c'),
            checkoutServiceCustomFilter(AD_HOC_DATA_VIEW_ID),
            messageExistsFilter(AD_HOC_DATA_VIEW_ID),
          ],
        },
        // the disabled filter does not exclude "c"
        expected: [
          ['@timestamp', 'service', 'message'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout', 'c'],
          ['Jan 4, 2024 @ 00:00:00.000', 'checkout', 'd'],
        ],
      },
    ];

    for (const { name, searchSource, locatorParams, expected } of cases) {
      apiTest(`exports the same CSV with both report types: ${name}`, async ({ apiClient }) => {
        const [searchSourceCsv, csvV2] = await Promise.all([
          exportCsv(apiClient, 'csv_searchsource', searchSource),
          exportCsv(apiClient, 'csv_v2', {
            locatorParams: [
              { id: DISCOVER_APP_LOCATOR, version: kibanaVersion, params: locatorParams },
            ],
          }),
        ]);

        // compared as exported, so the order of the rows, the columns and the formatting all have to match
        expect(csvV2).toBe(searchSourceCsv);
        // and guard against both reports being empty or failing in the same way
        const rows = parse(csvV2);
        const comparable = rows.map((row, rowIndex) =>
          row.map((value, columnIndex) => (expected[rowIndex]?.[columnIndex] === '*' ? '*' : value))
        );
        expect(comparable).toStrictEqual(expected);
      });
    }

    apiTest(
      'exports the same CSV with both report types when no columns are selected',
      async ({ apiClient }) => {
        const [searchSourceCsv, csvV2] = await Promise.all([
          exportCsv(apiClient, 'csv_searchsource', {
            searchSource: {
              index: dataViewSpec,
              query: { language: 'kuery', query: '' },
              filter: [
                rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
              ],
              sort: [desc('@timestamp')],
              fields: [field('*')],
            },
          }),
          exportCsv(apiClient, 'csv_v2', {
            locatorParams: [
              {
                id: DISCOVER_APP_LOCATOR,
                version: kibanaVersion,
                params: {
                  dataViewSpec,
                  columns: [],
                  sort: [['@timestamp', 'desc']],
                  query: { language: 'kuery', query: '' },
                  timeRange: absoluteTimeRange,
                },
              },
            ],
          }),
        ]);

        expect(csvV2).toBe(searchSourceCsv);
        const [header, ...rows] = parse(csvV2);
        // all the fields of the documents are exported, newest first
        expect(header).toStrictEqual(
          expect.arrayContaining(['@timestamp', 'bytes', 'message', 'service'])
        );
        expect(rows.map((row) => row[header.indexOf('message')])).toStrictEqual([
          'e',
          'd',
          'c',
          'b',
        ]);
      }
    );

    apiTest(
      'exports a saved ES|QL tab that was switched to Classic in Discover without saving',
      async ({ apiClient, apiServices }) => {
        esqlSessionId = await apiServices.discover.create({
          title: 'CSV parity ES|QL session',
          tabs: [
            {
              id: 'esql-tab',
              label: 'ES|QL',
              data_source: { type: 'esql', query: `FROM ${indexName}` },
            },
          ],
        });

        // Discover sends the state of the tab as it is on screen, which is a Classic search now, together with
        // the reference to the tab that was saved
        const csv = await exportCsv(apiClient, 'csv_v2', {
          locatorParams: [
            {
              id: DISCOVER_APP_LOCATOR,
              version: kibanaVersion,
              params: {
                savedSearchId: esqlSessionId,
                tab: { id: 'esql-tab' },
                dataViewSpec,
                columns: ['service', 'message'],
                sort: [['@timestamp', 'asc']],
                query: { language: 'kuery', query: '' },
                timeRange: absoluteTimeRange,
              },
            },
          ],
        });

        expect(parse(csv)).toStrictEqual([
          ['@timestamp', 'service', 'message'],
          ['Jan 2, 2024 @ 00:00:00.000', 'search', 'b'],
          ['Jan 3, 2024 @ 00:00:00.000', 'checkout', 'c'],
          ['Jan 4, 2024 @ 00:00:00.000', 'checkout', 'd'],
          ['Jan 5, 2024 @ 00:00:00.000', 'search', 'e'],
        ]);
      }
    );

    apiTest(
      'exports an ES|QL dashboard panel with the locator params that its panel action sends',
      async ({ apiClient }) => {
        // The panel action sends the query as it is, and the time range of the panel as a filter (the query
        // binds it with ?_tstart and ?_tend)
        const csv = await exportCsv(apiClient, 'csv_v2', {
          locatorParams: [
            {
              id: DISCOVER_APP_LOCATOR,
              version: kibanaVersion,
              params: {
                query: {
                  esql: `FROM ${indexName} | SORT @timestamp ASC | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | KEEP @timestamp, service, message`,
                },
                filters: [
                  rangeFilter(AD_HOC_DATA_VIEW_ID, absoluteTimeRange.from, absoluteTimeRange.to),
                ],
                columns: ['@timestamp', 'service', 'message'],
              },
            },
          ],
        });

        const [header, ...rows] = parse(csv);
        expect(header).toStrictEqual(['@timestamp', 'service', 'message']);
        expect(rows.map((row) => row.slice(1))).toStrictEqual([
          ['search', 'b'],
          ['checkout', 'c'],
          ['checkout', 'd'],
          ['search', 'e'],
        ]);
      }
    );
  }
);
