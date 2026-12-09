/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import assert from 'assert';
import { EsqlQuery } from '@elastic/esql';
import type { AggregateQuery } from '@kbn/es-query';
import { type ESQLControlVariable, ESQLVariableType } from '@kbn/esql-types';
import type { DataViewField } from '@kbn/data-views-plugin/common';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import {
  getESQLStatsQueryMeta,
  constructCascadeQuery,
  appendFilteringWhereClauseForCascadeLayout,
} from '.';
import { GROUP_NOT_SET_VALUE } from '../../../constants';

describe('cascaded documents helpers utils', () => {
  const dataViewMock = createStubDataView({
    spec: {},
  });

  describe('getESQLStatsQueryMeta', () => {
    it('should return an empty array of group by fields and applied functions if the query has a sub query as the data source', () => {
      const queryString = `
        FROM kibana_sample_data_logs, (FROM kibana_sample_data_flights)
        | STATS count = COUNT(bytes), average = AVG(memory)
              BY clientip
      `;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    it('does not process a query if it contains a categorize function with a function argument', () => {
      const queryString = `FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY CATEGORIZE(TO_UPPER(event.dataset))`;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    it('should return an array of the columns the query has been denoted to be grouped by with the STATS command', () => {
      const queryString = `
        FROM kibana_sample_data_logs, another_index
        | KEEP bytes, clientip, url.keyword, response.keyword
        | STATS Visits = COUNT(), Unique = COUNT_DISTINCT(clientip),
            p95 = PERCENTILE(bytes, 95), median = MEDIAN(bytes)
                BY type, url.keyword
        | EVAL total_records = TO_DOUBLE(count_4xx + count_5xx + count_rest)
        | DROP count_4xx, count_rest, total_records
        | LIMIT 123
      `;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([
        {
          field: 'type',
          type: 'column',
        },
        {
          field: 'url.keyword',
          type: 'column',
        },
      ]);
      expect(result.appliedFunctions).toEqual([
        { identifier: 'Visits', aggregation: 'COUNT' },
        { identifier: 'Unique', aggregation: 'COUNT_DISTINCT' },
        { identifier: 'p95', aggregation: 'PERCENTILE' },
        { identifier: 'median', aggregation: 'MEDIAN' },
      ]);
    });

    it('should return the appropriate metadata from the last STATS command when there are multiple stats commands in the query', () => {
      const queryString = `
        FROM kibana_sample_data_logs
        // First aggregate per client + per URL
        | STATS
            visits_per_client =
              COUNT(), // how many hits this client made to this URL
            p95_bytes_client =
              PERCENTILE(bytes, 95), // 95th percentile of bytes for this client+URL
            median_bytes_client =
              MEDIAN(bytes) // median of bytes for this client+URL
              BY url.keyword, clientip
        // Now roll up those per-client stats to the URL level
        | STATS
            unique_visitors =
              COUNT_DISTINCT(clientip), // how many distinct clients hit this URL
            total_visits =
              SUM(visits_per_client), // median across client-level medians
            p95_bytes_url =
              PERCENTILE(p95_bytes_client, 95), // 95th percentile across client-level p95s
            median_bytes_url =
              MEDIAN(median_bytes_client) // median across client-level medians
              BY url.keyword
        // Sort to see the busiest URLs on top
        | SORT total_visits DESC
      `;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([
        {
          field: 'url.keyword',
          type: 'column',
        },
      ]);
      expect(result.appliedFunctions).toEqual([
        { identifier: 'unique_visitors', aggregation: 'COUNT_DISTINCT' },
        { identifier: 'total_visits', aggregation: 'SUM' },
        { identifier: 'p95_bytes_url', aggregation: 'PERCENTILE' },
        { identifier: 'median_bytes_url', aggregation: 'MEDIAN' },
      ]);
    });

    it(`when the stats query provides unsupported functions as the by option, said functions should not be present in the returned metadata`, () => {
      const queryString = `FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY BUCKET(@timestamp, 1 hour), CATEGORIZE(bytes)`;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    it('should return the appropriate metadata when there are multiple stats commands in the query if value of a group references a field that was defined by a preceding command', () => {
      const queryString = `
       FROM kibana_sample_data_logs 
        | STATS count_per_day=COUNT(*) BY category=CATEGORIZE(message), @timestamp=BUCKET(@timestamp, 1 day) 
        | STATS count = SUM(count_per_day), Trend=VALUES(count_per_day) BY category
      `;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([
        {
          field: 'category',
          type: 'categorize',
        },
      ]);

      expect(result.appliedFunctions).toEqual([
        { identifier: 'count', aggregation: 'SUM' },
        { identifier: 'Trend', aggregation: 'VALUES' },
      ]);
    });

    it('should return metadata when a group field references a field that was declared as an aggregate by a preceding command', () => {
      const queryString = `
        FROM kibana_sample_data_logs
        | STATS x = MAX(bytes)
        | STATS c = COUNT(*) BY x
      `;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([{ field: 'x', type: 'column' }]);
      expect(result.appliedFunctions).toEqual([{ identifier: 'c', aggregation: 'COUNT' }]);
    });

    it('should return empty metadata instead of throwing when query metadata computation fails unexpectedly', () => {
      const fromSrcSpy = jest.spyOn(EsqlQuery, 'fromSrc').mockImplementation(() => {
        throw new Error('unexpected parse failure');
      });
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(
          getESQLStatsQueryMeta('FROM kibana_sample_data_logs | STATS COUNT(*) BY host')
        ).toEqual({
          groupByFields: [],
          appliedFunctions: [],
          exclusionReason: 'parse_failure',
        });
        expect(consoleErrorSpy).toHaveBeenCalled();
      } finally {
        fromSrcSpy.mockRestore();
        consoleErrorSpy.mockRestore();
      }
    });

    it('should return a single group by field when a where command follows a single-group STATS', () => {
      const queryString = `
     FROM kibana_sample_data_logs
      | WHERE clientip == "177.120.218.48"
      | STATS count = COUNT(bytes), average = AVG(memory)
            BY Pattern = CATEGORIZE(message)
      | WHERE
          Pattern ==
            "some random pattern"
      | SORT average ASC
      `;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([
        {
          field: 'Pattern',
          type: 'categorize',
        },
      ]);

      expect(result.appliedFunctions).toEqual([
        { identifier: 'count', aggregation: 'COUNT' },
        { identifier: 'average', aggregation: 'AVG' },
      ]);
    });

    it('should keep every STATS grouping field when a later WHERE mentions one of them', () => {
      const queryString = `
        FROM kibana_sample_data_logs
        | STATS count = COUNT(*) BY clientip, extension.keyword
        | WHERE \`extension.keyword\` IS NOT NULL
      `;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([
        { field: 'clientip', type: 'column' },
        { field: 'extension.keyword', type: 'column' },
      ]);
      expect(result.appliedFunctions).toEqual([{ identifier: 'count', aggregation: 'COUNT' }]);
    });

    it('should keep every STATS grouping field when a later WHERE filters an aggregate', () => {
      const queryString = `
        FROM kibana_sample_data_logs
        | STATS count = COUNT(*) BY clientip, extension.keyword
        | WHERE count > 10
      `;

      const result = getESQLStatsQueryMeta(queryString);

      expect(result.groupByFields).toEqual([
        { field: 'clientip', type: 'column' },
        { field: 'extension.keyword', type: 'column' },
      ]);
      expect(result.appliedFunctions).toEqual([{ identifier: 'count', aggregation: 'COUNT' }]);
    });

    it('should return an empty array of group by fields and applied functions if the query has a keep command that does not specify the current group field', () => {
      const queryString = `
        FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | KEEP count
      `;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    it('should return empty metadata when a group field is an inline cast wrapping an unsupported function', () => {
      const queryString = `FROM kibana_sample_data_logs | STATS count = COUNT(*) BY ts = BUCKET(@timestamp, 1 hour)::string`;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    it('should return empty metadata when a group field among multiple is an inline cast wrapping an unsupported function', () => {
      const queryString = `FROM kibana_sample_data_logs | STATS count = COUNT(*) BY agent.keyword, ts = BUCKET(@timestamp, 1 hour)::string`;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    it('should allow an inline cast of a simple column', () => {
      const queryString = `FROM kibana_sample_data_logs | STATS count = COUNT(*) BY casted = clientip::keyword`;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([{ field: 'casted', type: 'inlineCast' }]);
      expect(result.appliedFunctions).toEqual([{ identifier: 'count', aggregation: 'COUNT' }]);
    });

    it('should return the appropriate metadata despite there being a keep, as long as it specifies the current group field', () => {
      const queryString = `
        FROM kibana_sample_data_logs | STATS Visits = COUNT(), Unique = COUNT_DISTINCT(clientip), p95 = PERCENTILE(bytes, 95), median = MEDIAN(bytes) BY response.keyword | KEEP Visits, Unique, p95, median, response.keyword | LIMIT 123
      `;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([{ field: 'response.keyword', type: 'column' }]);
      expect(result.appliedFunctions).toEqual([
        { aggregation: 'COUNT', identifier: 'Visits' },
        { aggregation: 'COUNT_DISTINCT', identifier: 'Unique' },
        { aggregation: 'PERCENTILE', identifier: 'p95' },
        { aggregation: 'MEDIAN', identifier: 'median' },
      ]);
    });

    it('should return an empty array of group by fields and applied functions if the query contains the TS_INFO command', () => {
      const queryString = `
        TS kibana_sample_data_logstsdb | TS_INFO | STATS count = COUNT() BY metric_name
      `;

      const result = getESQLStatsQueryMeta(queryString);
      expect(result.groupByFields).toEqual([]);
      expect(result.appliedFunctions).toEqual([]);
    });

    describe('exclusion reasons', () => {
      it.each([
        [
          'the query sources its data from a subquery',
          'FROM kibana_sample_data_logs, (FROM kibana_sample_data_flights) | STATS count = COUNT(bytes) BY clientip',
          'subquery_source',
        ],
        [
          'the query reads synthetic timeseries metadata',
          'TS kibana_sample_data_logstsdb | TS_INFO | STATS count = COUNT() BY metric_name',
          'timeseries_info_source',
        ],
        [
          'the query declares no STATS command',
          'FROM kibana_sample_data_logs | WHERE bytes > 1000 | LIMIT 10',
          'no_stats_command',
        ],
        [
          'the query could not be parsed',
          // the parser reports this on the result rather than throwing, and the half built AST
          // declares no STATS command, which is not the same thing as a query that has none
          'FROM kibana_sample_data_logs | STATS count = COUNT(bytes) BY',
          'parse_failure',
        ],
        [
          'a command the parser does not recognise precedes the STATS command',
          'FRM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip',
          'parse_failure',
        ],
        [
          'the STATS command declares no grouping options',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*)',
          'no_grouping_options',
        ],
        [
          'a grouping option applies an unsupported function',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY ts = BUCKET(@timestamp, 1 hour)::string',
          'unsupported_grouping_function',
        ],
        [
          'a KEEP command strips the grouping option',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | KEEP count',
          'group_field_stripped',
        ],
        [
          'a DROP command strips the grouping option',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | DROP clientip',
          'group_field_stripped',
        ],
        [
          'a DROP command strips the grouping option through a wildcard pattern',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | DROP client*',
          'group_field_stripped',
        ],
      ])('reports why no metadata was produced when %s', (_, queryString, exclusionReason) => {
        const result = getESQLStatsQueryMeta(queryString);
        expect(result.groupByFields).toEqual([]);
        expect(result.exclusionReason).toBe(exclusionReason);
      });

      it.each([
        [
          'a KEEP command lists the grouping option alongside other columns',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | KEEP clientip, count',
        ],
        [
          'a KEEP command matches the grouping option through a wildcard pattern',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | KEEP client*',
        ],
        [
          'a DROP command names a column other than the grouping option',
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip | DROP count',
        ],
      ])('still offers the cascade experience when %s', (_, queryString) => {
        const result = getESQLStatsQueryMeta(queryString);
        expect(result.groupByFields).toEqual([{ field: 'clientip', type: 'column' }]);
        expect(result.exclusionReason).toBeUndefined();
      });

      it('withholds the cascade experience from TS queries that declare multiple STATS commands', () => {
        // a STATS command preceding the one driving the cascade is carried over verbatim into the
        // FROM query built for a leaf node, which cannot resolve TS only aggregate functions
        const queryString = `
          TS kibana_sample_data_logstsdb
          | STATS peak = MAX(AVG_OVER_TIME(bytes_gauge)) BY host.name, agent.keyword
          | STATS count = COUNT(peak) BY host.name
        `;

        const result = getESQLStatsQueryMeta(queryString);
        expect(result.groupByFields).toEqual([]);
        expect(result.appliedFunctions).toEqual([]);
        expect(result.exclusionReason).toBe('timeseries_multiple_stats');
      });

      it.each([
        [
          'a TS source, with a STATS inside a branch',
          `
          TS kibana_sample_data_logstsdb
          | FORK (WHERE bytes_gauge > 1000 | STATS peak = MAX(AVG_OVER_TIME(bytes_gauge)) BY host.name)
                 (WHERE bytes_gauge <= 1000)
          | STATS count = COUNT(*) BY host.name
        `,
        ],
        [
          'a TS source, with no STATS inside a branch',
          `
          TS kibana_sample_data_logstsdb
          | FORK (WHERE bytes_gauge > 1000) (WHERE bytes_gauge <= 1000)
          | STATS count = COUNT(*) BY host.name
        `,
        ],
        [
          'a FROM source, with a STATS inside a branch',
          `
          FROM kibana_sample_data_logs
          | FORK (WHERE bytes > 1000 | STATS peak = MAX(bytes) BY host.name)
                 (WHERE bytes <= 1000)
          | STATS count = COUNT(*) BY host.name
        `,
        ],
        [
          'a FROM source, with no STATS inside a branch',
          `
          FROM kibana_sample_data_logs
          | FORK (WHERE bytes > 1000) (WHERE bytes <= 1000)
          | STATS count = COUNT(*) BY host.name
        `,
        ],
      ])(
        'withholds the cascade experience from a query declaring a FORK command: %s',
        (_, queryString) => {
          // the branches interleave into one result without the rows saying which branch produced
          // them, so no row can be resolved back to the documents behind it
          const result = getESQLStatsQueryMeta(queryString);
          expect(result.groupByFields).toEqual([]);
          expect(result.appliedFunctions).toEqual([]);
          expect(result.exclusionReason).toBe('fork_command');
        }
      );

      it('leaves TS queries with a single STATS command alone', () => {
        const queryString = `
          TS kibana_sample_data_logstsdb
          | STATS count = COUNT(AVG_OVER_TIME(bytes_gauge)) BY host.name
        `;

        const result = getESQLStatsQueryMeta(queryString);
        expect(result.groupByFields).toEqual([{ field: 'host.name', type: 'column' }]);
        expect(result.exclusionReason).toBeUndefined();
      });

      it('does not report a reason when metadata was produced', () => {
        const result = getESQLStatsQueryMeta(
          'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY clientip'
        );
        expect(result.groupByFields).toEqual([{ field: 'clientip', type: 'column' }]);
        expect(result.exclusionReason).toBeUndefined();
      });
    });
  });

  describe('constructCascadeQuery', () => {
    describe('leaf queries', () => {
      const nodeType = 'leaf';

      describe('record field column group operations', () => {
        it('should not include the stats command in the cascade query if it does not have any aggregates', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs | STATS BY clientip
            `,
          };

          const nodePath = ['clientip'];
          const nodePathMap = { clientip: '192.168.1.1' };

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | WHERE clientip == "192.168.1.1"'
          );
        });

        it('should construct a valid cascade leaf query for a query with just one column', () => {
          const editorQuery: AggregateQuery = {
            esql: `
                FROM kibana_sample_data_logs
                | STATS count() BY clientip
                | LIMIT 100
              `,
          };

          const nodePath = ['clientip'];
          const nodePathMap = { clientip: '192.168.1.1' };

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | INLINE STATS COUNT() BY clientip | WHERE clientip == "192.168.1.1"'
          );
        });

        it('should construct a valid cascade leaf query for a query with multiple columns and multiple STATS commands', () => {
          const editorQuery: AggregateQuery = {
            esql: `
                FROM kibana_sample_data_logs
                // First aggregate per client + per URL
                | STATS
                    visits_per_client =
                      COUNT(), // how many hits this client made to this URL
                    p95_bytes_client =
                      PERCENTILE(bytes, 95), // 95th percentile of bytes for this client+URL
                    median_bytes_client =
                      MEDIAN(bytes) // median of bytes for this client+URL
                      BY url.keyword, clientip
                // Now roll up those per-client stats to the URL level
                | STATS
                    unique_visitors =
                      COUNT_DISTINCT(clientip), // how many distinct clients hit this URL
                    total_visits =
                      SUM(visits_per_client), // median across client-level medians
                    p95_bytes_url =
                      PERCENTILE(p95_bytes_client, 95), // 95th percentile across client-level p95s
                    median_bytes_url =
                      MEDIAN(median_bytes_client) // median across client-level medians
                      BY url.keyword
                // Sort to see the busiest URLs on top
                | SORT total_visits DESC
              `,
          };

          const nodePath = ['url.keyword'];
          const nodePathMap = {
            'url.keyword': 'https://www.elastic.co/downloads/beats/metricbeat',
          };

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | INLINE STATS visits_per_client = COUNT(), p95_bytes_client = PERCENTILE(bytes, 95), median_bytes_client = MEDIAN(bytes) BY url.keyword, clientip | INLINE STATS unique_visitors = COUNT_DISTINCT(clientip), total_visits = SUM(visits_per_client), p95_bytes_url = PERCENTILE(p95_bytes_client, 95), median_bytes_url = MEDIAN(median_bytes_client) BY url.keyword | WHERE `url.keyword` == "https://www.elastic.co/downloads/beats/metricbeat"'
          );
        });

        it('should preserve runtime declarations created by EVAL commands that precede  a STATS command', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM remote_cluster:traces* | EVAL event = CASE(span.duration.us > 100000, "Bad", "Good") | STATS COUNT (*) by event
            `,
          };

          const nodePath = ['event'];
          const nodePathMap = { event: 'Bad' };

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM remote_cluster:traces* | EVAL event = CASE(span.duration.us > 100000, "Bad", "Good") | INLINE STATS COUNT(*) BY event | WHERE event == "Bad"'
          );
        });

        it('should construct a cascade leaf query when a later STATS groups by a prior aggregate alias', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs
              | STATS x = MAX(bytes)
              | STATS c = COUNT(*) BY x
            `,
          };

          const nodePath = ['x'];
          const nodePathMap = { x: '33' };

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | INLINE STATS x = MAX(bytes) | INLINE STATS c = COUNT(*) BY x | WHERE x == 33'
          );
        });

        it('generate a valid cascade leaf query for a valid stats command that has a parameter value for a grouping option', () => {
          const editorQuery: AggregateQuery = {
            esql: `
             FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY ??field
            `,
          };

          const nodePath = ['??field'];
          const nodePathMap = { '??field': 'some value' };

          const esqlVariables: ESQLControlVariable[] = [
            {
              key: 'field',
              type: ESQLVariableType.FIELDS,
              value: 'bytes',
            },
          ];

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables,
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | INLINE STATS count = COUNT(bytes), average = AVG(memory) BY ??field | WHERE bytes == "some value"'
          );
        });

        it('uses match phrase query when the selected column is a text or keyword field that is not aggregatable', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY tags
            `,
          };

          const nodePath = ['tags'];
          const nodePathMap = { tags: 'some random pattern' };

          // apply this mock only for this test
          jest.spyOn(dataViewMock.fields, 'getByName').mockReturnValueOnce({
            esTypes: ['text', 'keyword'],
            aggregatable: false,
          } as unknown as DataViewField);

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | WHERE MATCH_PHRASE(tags, "some random pattern")'
          );
        });

        it('constructs a FROM-based cascade query when the editor query uses a TS command', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb
              | STATS count = COUNT(AVG_OVER_TIME(bytes_gauge)) BY agent.keyword
            `,
          };

          const nodePath = ['agent.keyword'];
          const nodePathMap = { 'agent.keyword': 'Mozilla/5.0' };

          jest.spyOn(dataViewMock.fields, 'getByName').mockReturnValueOnce({
            esTypes: ['text', 'keyword'],
            aggregatable: false,
          } as unknown as DataViewField);

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE MATCH_PHRASE(`agent.keyword`, "Mozilla/5.0")'
          );
        });

        it('uses match phrase query when the selected column is a multi field with a parent field that is a text or keyword field that is not aggregatable', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY tags.keyword
            `,
          };

          const nodePath = ['tags.keyword'];
          const nodePathMap = { 'tags.keyword': 'some random pattern' };

          const mockImpl: jest.Mocked<typeof dataViewMock.fields.getByName> = (fieldName) => {
            return {
              esTypes: ['text', 'keyword'],
              aggregatable: fieldName === 'tags.keyword',
              ...(fieldName === 'tags.keyword'
                ? {
                    subType: {
                      multi: {
                        parent: 'tags',
                      },
                    },
                  }
                : {}),
            } as unknown as DataViewField;
          };

          // only apply this mock for this test
          jest
            .spyOn(dataViewMock.fields, 'getByName')
            .mockImplementationOnce(mockImpl) // satisfies first the call to getByName that marks the field as subType
            .mockImplementationOnce(mockImpl); // satisfies the call to getByName for the parent field

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });

          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | WHERE MATCH_PHRASE(`tags.keyword`, "some random pattern")'
          );
        });

        it('uses postfix unary expression when the selected column is the denoted "GROUP_NOT_SET_VALUE"', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY clientip
            `,
          };

          const nodePath = ['clientip'];
          const nodePathMap = { clientip: GROUP_NOT_SET_VALUE };

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath,
            nodePathMap,
          });
          expect(cascadeQuery).toBeDefined();
          expect(cascadeQuery!.esql).toBe(
            'FROM kibana_sample_data_logs | INLINE STATS count = COUNT(bytes), average = AVG(memory) BY clientip | WHERE clientip IS NULL'
          );
        });
      });

      describe('aggregate value constraints', () => {
        const stubField = (field: Partial<DataViewField>) => field as unknown as DataViewField;

        const mockDataViewFields = (fields: Record<string, Partial<DataViewField>>) => {
          jest
            .spyOn(dataViewMock.fields, 'getByName')
            .mockImplementation((fieldName) =>
              fields[fieldName] ? stubField(fields[fieldName]) : undefined
            );
        };

        const keywordField = {
          type: 'string',
          esTypes: ['keyword'],
          aggregatable: true,
          searchable: true,
        };

        // not aggregatable, which is what requires the match phrase predicate
        const textField = {
          type: 'string',
          esTypes: ['text'],
          aggregatable: false,
          searchable: true,
        };

        afterEach(() => {
          jest.restoreAllMocks();
        });

        it('omits the INLINE STATS command for TS queries, constraining documents with the values displayed for the expanded row', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS metrics-elastic_agent.elastic_agent*
              | WHERE beat.stats.libbeat.output.write.bytes IS NOT NULL
              | STATS values(component.id) BY host.name
            `,
          };

          mockDataViewFields({
            'host.name': keywordField,
            'component.id': textField,
          });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'kahr-agent-wire-test' },
            nodeAggregatedValues: { 'values(component.id)': ['elastic-otel-collector'] },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM metrics-elastic_agent.elastic_agent* | WHERE beat.stats.libbeat.output.write.bytes IS NOT NULL | WHERE `host.name` == "kahr-agent-wire-test" AND MV_INTERSECTS(`component.id`, ["elastic-otel-collector"])'
          );
        });

        it('omits the INLINE STATS command for TS queries that use time series only aggregates', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb
              | STATS count = COUNT(AVG_OVER_TIME(bytes_gauge)) BY agent.keyword
            `,
          };

          mockDataViewFields({ 'agent.keyword': keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['agent.keyword'],
            nodePathMap: { 'agent.keyword': 'Mozilla/5.0' },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `agent.keyword` == "Mozilla/5.0"'
          );
        });

        it('refuses to build a leaf query for a query declaring a FORK command', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb
              | FORK (WHERE bytes_gauge > 1000 | STATS peak = MAX(AVG_OVER_TIME(bytes_gauge)) BY host.name)
                     (WHERE bytes_gauge <= 1000)
              | STATS count = COUNT(*) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField });

          expect(() =>
            constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
            })
          ).toThrow('Queries declaring a FORK command are not supported');
        });

        it('refuses to build a leaf query for a TS query that declares multiple STATS commands', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb
              | STATS peak = MAX(AVG_OVER_TIME(bytes_gauge)) BY host.name, agent.keyword
              | STATS count = COUNT(peak) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField });

          expect(() =>
            constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
            })
          ).toThrow('TS source queries with multiple STATS commands are not supported');
        });

        it('constrains documents with the values displayed for the expanded row, leaving the grouping on a text field to match phrase', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | WHERE clientip IS NOT NULL | STATS values(tags) BY host
            `,
          };

          mockDataViewFields({
            host: { type: 'string', esTypes: ['text'], aggregatable: false, searchable: true },
            tags: textField,
          });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host'],
            nodePathMap: { host: 'www.elastic.co' },
            nodeAggregatedValues: { 'values(tags)': ['info'] },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE clientip IS NOT NULL | WHERE MATCH_PHRASE(host, "www.elastic.co") AND MV_INTERSECTS(tags, ["info"])'
          );
        });

        it('combines the values of an aggregate with OR, and multiple aggregates with AND, with a single MV_INTERSECTS per aggregate', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS values(tags), level_values = VALUES(log.level) BY host.name
            `,
          };

          mockDataViewFields({
            'host.name': keywordField,
            tags: textField,
            'log.level': keywordField,
          });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            nodeAggregatedValues: {
              'values(tags)': ['info', 'warning'],
              level_values: ['error'],
            },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(tags, ["info", "warning"]) AND MV_INTERSECTS(`log.level`, ["error"])'
          );
        });

        it('uses MV_INTERSECTS, casting the values to the type of the field, for fields that do not require a match phrase', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS values(bytes), values(@timestamp) BY host.name
            `,
          };

          mockDataViewFields({
            'host.name': keywordField,
            bytes: {
              type: 'number',
              esTypes: ['long'],
              aggregatable: true,
              searchable: true,
            },
            '@timestamp': {
              type: 'date',
              esTypes: ['date'],
              aggregatable: true,
              searchable: true,
            },
          });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            nodeAggregatedValues: {
              'values(bytes)': [1024, 2048.5],
              'values(@timestamp)': ['2026-10-29T19:46:14.000Z'],
            },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(bytes, ([1024, 2048.5])::LONG) AND MV_INTERSECTS(@timestamp, (["2026-10-29T19:46:14.000Z"])::DATE)'
          );
        });

        it('emits one predicate per distinct value when a value is displayed more than once', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, tags: textField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            // the values of several result rows are collected into one cascade node
            nodeAggregatedValues: { 'values(tags)': ['info', 'warning', 'info'] },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(tags, ["info", "warning"])'
          );
        });

        describe('sources other than TS', () => {
          const textGroupField = {
            type: 'string',
            esTypes: ['text'],
            aggregatable: false,
            searchable: true,
          };

          const buildCascadeQuery = (sourceCommand: string) => {
            mockDataViewFields({ host: textGroupField, tags: keywordField });

            return constructCascadeQuery({
              query: {
                esql: `${sourceCommand} kibana_sample_data_logstsdb | STATS values(tags) BY host`,
              },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host'],
              nodePathMap: { host: 'www.elastic.co' },
              nodeAggregatedValues: { 'values(tags)': ['info', 'warning'] },
              operationConfiguration: { maxAggregateFilterValues: 20 },
            });
          };

          it('leaves the documents of a FROM source unconstrained by the values the row displays', () => {
            // a FROM source computes its aggregates the same way the leaf query would, so the values
            // the row displays say nothing the documents behind it contradict. Only the grouping on a
            // text field, which drops the STATS, still needs its match phrase
            const cascadeQuery = buildCascadeQuery('FROM');

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE MATCH_PHRASE(host, "www.elastic.co")'
            );
          });

          it('constrains the documents of a TS source, which is where the two disagree', () => {
            const cascadeQuery = buildCascadeQuery('TS');

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE MATCH_PHRASE(host, "www.elastic.co") AND MV_INTERSECTS(tags, ["info", "warning"])'
            );
          });

          it('reports no skipped aggregate for a FROM source, since the cap is not what left it out', () => {
            const onAggregateFilterSkipped = jest.fn();

            mockDataViewFields({ host: textGroupField, tags: keywordField });

            constructCascadeQuery({
              query: { esql: 'FROM kibana_sample_data_logstsdb | STATS values(tags) BY host' },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host'],
              nodePathMap: { host: 'www.elastic.co' },
              nodeAggregatedValues: {
                'values(tags)': Array.from({ length: 50 }, (_, idx) => `tag-${idx}`),
              },
              operationConfiguration: { onAggregateFilterSkipped, maxAggregateFilterValues: 20 },
            });

            expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
          });
        });

        it('filters on null when the row held no value for the aggregate', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, tags: textField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            // the aggregate functions we filter on skip nulls, so a null reported for the row
            // means every document behind it lacks the field
            nodeAggregatedValues: { 'values(tags)': null },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND tags IS NULL'
          );
        });

        describe('values the row displays that are empty or blank', () => {
          // the reducer that fills these collects the values of a filtering aggregate into an
          // array, so a lone value still arrives as an array of one
          const buildCascadeQueryForDisplayedValues = (
            displayedValues: Array<string | number> | null
          ) => {
            const editorQuery: AggregateQuery = {
              esql: `
                TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name
              `,
            };

            mockDataViewFields({ 'host.name': keywordField, tags: textField });

            return constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: { 'values(tags)': displayedValues },
            });
          };

          it('constrains the documents on the empty value the row displays', () => {
            // the row displays the empty value, so the documents holding it belong to the row,
            // and MV_INTERSECTS reaches them even when they hold several values
            const cascadeQuery = buildCascadeQueryForDisplayedValues(['']);

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(tags, [""])'
            );
          });

          it('keeps the empty value alongside the values it displays next to it', () => {
            const cascadeQuery = buildCascadeQueryForDisplayedValues(['', 'info']);

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(tags, ["", "info"])'
            );
          });

          it('lists an empty value collected from several result rows once', () => {
            const cascadeQuery = buildCascadeQueryForDisplayedValues(['', 'info', '']);

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(tags, ["", "info"])'
            );
          });

          it.each([
            [' ', ' '],
            ['  ', '  '],
            // the printer escapes a tab on its way into the literal
            ['\t', '\\t'],
          ])(
            'matches on the value itself when the row displays %p, which the documents really hold',
            (whitespaceValue, printedValue) => {
              // the documents really hold these values, so they are listed as they are
              const cascadeQuery = buildCascadeQueryForDisplayedValues([whitespaceValue]);

              assert(cascadeQuery);
              expect(cascadeQuery.esql).toBe(
                `FROM kibana_sample_data_logstsdb | WHERE \`host.name\` == "www.elastic.co" AND MV_INTERSECTS(tags, ["${printedValue}"])`
              );
            }
          );

          it('tells an empty value apart from an aggregate the row reported as null', () => {
            // an empty value says the documents hold the field and it is empty, a null says they
            // do not hold it at all, so the two cannot share a predicate
            const emptyValueQuery = buildCascadeQueryForDisplayedValues(['']);
            const nullAggregateQuery = buildCascadeQueryForDisplayedValues(null);

            assert(emptyValueQuery);
            assert(nullAggregateQuery);
            expect(emptyValueQuery.esql).toContain('MV_INTERSECTS(tags, [""])');
            expect(emptyValueQuery.esql).not.toContain('IS NULL');
            expect(nullAggregateQuery.esql).toContain('tags IS NULL');
            expect(nullAggregateQuery.esql).not.toContain('MV_INTERSECTS');
          });

          it('keeps the empty value when it sits among the numbers of another aggregate', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                TS kibana_sample_data_logstsdb | STATS values(tags), count = COUNT(*) BY host.name
              `,
            };

            mockDataViewFields({ 'host.name': keywordField, tags: textField });

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              // COUNT has no per document equivalent, so it contributes nothing either way
              nodeAggregatedValues: { 'values(tags)': [''], count: 12 },
            });

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(tags, [""])'
            );
          });
        });

        it.each([
          ['a DROP command names the aggregate', '| DROP tags_seen'],
          ['a DROP command matches the aggregate through a wildcard pattern', '| DROP tags_*'],
          ['a KEEP command leaves the aggregate out', '| KEEP `host.name`'],
        ])('leaves documents unconstrained when %s', (_, projection) => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS tags_seen = values(tags) BY host.name ${projection}
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            // the aggregate never reached the result, so the row reports it the same way it reports
            // one that held null for every document, and only the query tells the two apart
            nodeAggregatedValues: { tags_seen: null },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
          );
        });

        it('still filters on null when a projection leaves the aggregate in place', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS tags_seen = values(tags), count = COUNT(*) BY host.name | DROP count
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            nodeAggregatedValues: { tags_seen: null },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND tags IS NULL'
          );
        });

        it('leaves documents unconstrained when an aggregate is absent from the row', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb | STATS values(tags), COUNT(*) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            // an absent aggregate says nothing about the documents, unlike one reported as null
            nodeAggregatedValues: { 'COUNT(*)': 12 },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
          );
        });

        it('ignores aggregates that have no document level equivalent', () => {
          const onAggregateFilterSkipped = jest.fn();
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb
              | STATS count = COUNT(bytes), average = AVG(bytes), VALUES(TO_UPPER(message)) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, message: keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            nodeAggregatedValues: {
              count: 10,
              average: 1024,
              'VALUES(TO_UPPER(message))': ['SOME MESSAGE'],
            },
            operationConfiguration: { onAggregateFilterSkipped },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
          );
          // COUNT and AVG reduce the group to a figure the row never claimed its documents carry,
          // while the values collected from an expression are displayed and go unconstrained
          expect(onAggregateFilterSkipped).toHaveBeenCalledTimes(1);
          expect(onAggregateFilterSkipped).toHaveBeenCalledWith({
            reason: 'aggregate_over_expression',
            aggregate: 'VALUES(TO_UPPER(message))',
            valueCount: 1,
          });
        });

        it('ignores aggregates on fields that no predicate can target', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              TS kibana_sample_data_logstsdb
              | STATS values(conflicting.field), values(missing.field), values(unindexed.field), values(metric.field) BY host.name
            `,
          };

          mockDataViewFields({
            'host.name': keywordField,
            // mapped as a different type in the indices queried, so there is no type to cast the values to
            'conflicting.field': {
              ...keywordField,
              esTypes: ['keyword', 'long'],
            },
            'unindexed.field': { ...keywordField, searchable: false },
            'metric.field': {
              type: 'unknown',
              esTypes: ['aggregate_metric_double'],
              aggregatable: true,
              searchable: true,
            },
          });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            nodeAggregatedValues: {
              'values(conflicting.field)': ['some value'],
              'values(missing.field)': ['some value'],
              'values(unindexed.field)': ['some value'],
              'values(metric.field)': ['some value'],
            },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
          );
        });

        describe('aggregates displaying more values than the cap the caller set', () => {
          const maxAggregateFilterValues = 20;

          const buildCascadeQuery = (
            valueCount: number,
            onAggregateFilterSkipped?: jest.Mock,
            field: Partial<DataViewField> = keywordField
          ) => {
            mockDataViewFields({ 'host.name': keywordField, tags: field });

            return constructCascadeQuery({
              query: {
                esql: 'TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name',
              },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: {
                'values(tags)': Array.from({ length: valueCount }, (_, idx) => `tag-${idx}`),
              },
              operationConfiguration: { onAggregateFilterSkipped, maxAggregateFilterValues },
            });
          };

          it('builds the predicate for as many values as the cap allows, without reporting a skip', () => {
            const onAggregateFilterSkipped = jest.fn();

            const cascadeQuery = buildCascadeQuery(
              maxAggregateFilterValues,
              onAggregateFilterSkipped
            );

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toContain('MV_INTERSECTS(tags, ["tag-0"');
            expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
          });

          it('leaves the documents unconstrained by an aggregate over the cap and reports how many values it displayed', () => {
            const onAggregateFilterSkipped = jest.fn();

            const cascadeQuery = buildCascadeQuery(
              maxAggregateFilterValues + 1,
              onAggregateFilterSkipped
            );

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
            );
            expect(onAggregateFilterSkipped).toHaveBeenCalledTimes(1);
            expect(onAggregateFilterSkipped).toHaveBeenCalledWith({
              reason: 'over_cap',
              aggregate: 'values(tags)',
              valueCount: maxAggregateFilterValues + 1,
              maxValues: maxAggregateFilterValues,
            });
          });

          it('enforces a cap of 0 rather than treating it as unlimited', () => {
            const onAggregateFilterSkipped = jest.fn();

            mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

            const cascadeQuery = constructCascadeQuery({
              query: {
                esql: 'TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name',
              },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: {
                'values(tags)': ['tag-0'],
              },
              operationConfiguration: { onAggregateFilterSkipped, maxAggregateFilterValues: 0 },
            });

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
            );
            expect(onAggregateFilterSkipped).toHaveBeenCalledTimes(1);
            expect(onAggregateFilterSkipped).toHaveBeenCalledWith({
              reason: 'over_cap',
              aggregate: 'values(tags)',
              valueCount: 1,
              maxValues: 0,
            });
          });

          it('counts the distinct values, since the same value can be displayed more than once', () => {
            const onAggregateFilterSkipped = jest.fn();

            mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

            const cascadeQuery = constructCascadeQuery({
              query: {
                esql: 'TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name',
              },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: {
                'values(tags)': Array.from(
                  { length: maxAggregateFilterValues * 2 },
                  (_, idx) => `tag-${idx % 2}`
                ),
              },
              operationConfiguration: { onAggregateFilterSkipped, maxAggregateFilterValues },
            });

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toContain('MV_INTERSECTS(tags, ["tag-0", "tag-1"])');
            expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
          });

          it('reports the field rather than the cap when no predicate could have been built anyway', () => {
            const onAggregateFilterSkipped = jest.fn();

            // a field that is not searchable has no predicate at any number of values,
            // so the cap is not what left its documents unconstrained
            buildCascadeQuery(maxAggregateFilterValues + 1, onAggregateFilterSkipped, {
              ...keywordField,
              searchable: false,
            });

            expect(onAggregateFilterSkipped).toHaveBeenCalledWith(
              expect.objectContaining({ reason: 'unsupported_field' })
            );
          });

          it('constrains the documents by every value when the caller sets no cap', () => {
            const onAggregateFilterSkipped = jest.fn();

            mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

            const cascadeQuery = constructCascadeQuery({
              query: {
                esql: 'TS kibana_sample_data_logstsdb | STATS values(tags) BY host.name',
              },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: {
                'values(tags)': Array.from({ length: 500 }, (_, idx) => `tag-${idx}`),
              },
              operationConfiguration: { onAggregateFilterSkipped },
            });

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toContain('MV_INTERSECTS(tags, ["tag-0"');
            expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
          });
        });

        describe('columns the query redefines before the STATS command', () => {
          const longField = {
            type: 'number',
            esTypes: ['long'],
            aggregatable: true,
            searchable: true,
          };

          const buildCascadeQuery = (
            pipelineBeforeStats: string,
            aggregatedValues: Record<string, Array<string | number> | null>,
            onAggregateFilterSkipped?: jest.Mock
          ) => {
            mockDataViewFields({ 'host.name': keywordField, bytes: longField });

            return constructCascadeQuery({
              query: {
                esql: `TS kibana_sample_data_logstsdb | ${pipelineBeforeStats} | STATS ${Object.keys(
                  aggregatedValues
                ).join(', ')} BY host.name`,
              },
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: aggregatedValues,
              operationConfiguration: { onAggregateFilterSkipped },
            });
          };

          it('reports the redefined column, so the row can say its documents were not narrowed by it', () => {
            const onAggregateFilterSkipped = jest.fn();

            buildCascadeQuery(
              'EVAL bytes = TO_STRING(bytes)',
              { 'values(bytes)': ['1024', '2048'] },
              onAggregateFilterSkipped
            );

            expect(onAggregateFilterSkipped).toHaveBeenCalledWith({
              reason: 'column_defined_by_query',
              aggregate: 'values(bytes)',
              valueCount: 2,
            });
          });

          it('stays silent for a redefined column the row displayed no value for', () => {
            const onAggregateFilterSkipped = jest.fn();

            buildCascadeQuery(
              'EVAL bytes = TO_STRING(bytes)',
              { 'values(bytes)': null },
              onAggregateFilterSkipped
            );

            expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
          });

          it.each([
            ['EVAL overwrites it', 'EVAL bytes = TO_STRING(bytes)'],
            ['RENAME gives it the name', 'RENAME bytes_in AS bytes'],
            ['DISSECT writes it', 'DISSECT message "%{bytes} %{rest}"'],
            ['GROK writes it', 'GROK message "%{NUMBER:bytes}"'],
          ])(
            'leaves documents unconstrained on a column the query redefines (%s)',
            (_label, pipelineBeforeStats) => {
              const cascadeQuery = buildCascadeQuery(pipelineBeforeStats, {
                'values(bytes)': ['1024'],
              });

              assert(cascadeQuery);
              expect(cascadeQuery.esql).toBe(
                `FROM kibana_sample_data_logstsdb | ${pipelineBeforeStats} | WHERE \`host.name\` == "www.elastic.co"`
              );
            }
          );

          it('constrains the aggregates over columns the query left as they are, next to the ones it redefined', () => {
            const cascadeQuery = buildCascadeQuery('EVAL host_upper = TO_UPPER(host.name)', {
              'values(bytes)': [1024],
              'values(host_upper)': ['WWW.ELASTIC.CO'],
            });

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | EVAL host_upper = TO_UPPER(host.name) | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(bytes, ([1024])::LONG)'
            );
          });

          it('still narrows a redefined column on the null its row displays, which holds whatever its type', () => {
            const cascadeQuery = buildCascadeQuery('EVAL bytes = TO_STRING(bytes)', {
              'values(bytes)': null,
            });

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | EVAL bytes = TO_STRING(bytes) | WHERE `host.name` == "www.elastic.co" AND bytes IS NULL'
            );
          });
        });

        describe('casting the values displayed to the type of the field', () => {
          const buildCascadeQueryForField = (
            field: Partial<DataViewField>,
            displayedValues: Array<string | number>
          ) => {
            const editorQuery: AggregateQuery = {
              esql: `
                TS kibana_sample_data_logstsdb | STATS values(field.under.test) BY host.name
              `,
            };

            mockDataViewFields({
              'host.name': keywordField,
              'field.under.test': field,
            });

            return constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath: ['host.name'],
              nodePathMap: { 'host.name': 'www.elastic.co' },
              nodeAggregatedValues: {
                'values(field.under.test)': displayedValues,
              },
            });
          };

          const fieldMappedAs = (esType: string): Partial<DataViewField> => ({
            type: 'unknown',
            esTypes: [esType],
            aggregatable: true,
            searchable: true,
          });

          it.each([
            ['ip', ['10.0.0.1', '10.0.0.2'], '(["10.0.0.1", "10.0.0.2"])::IP'],
            ['long', [1, 2], '([1, 2])::LONG'],
            ['integer', [1, 2], '([1, 2])::INTEGER'],
            ['unsigned_long', [1, 2], '([1, 2])::UNSIGNED_LONG'],
            [
              'date_nanos',
              ['2026-10-29T19:46:14.123456789Z'],
              '(["2026-10-29T19:46:14.123456789Z"])::DATE_NANOS',
            ],
            ['version', ['1.2.3'], '(["1.2.3"])::VERSION'],
            ['boolean', ['true'], '(["true"])::BOOLEAN'],
            ['geo_point', ['POINT (-71.0 42.3)'], '(["POINT (-71.0 42.3)"])::GEO_POINT'],
            ['cartesian_point', ['POINT (1 2)'], '(["POINT (1 2)"])::CARTESIAN_POINT'],
            // ES|QL reads these as another type, and a whole number would otherwise be read as an integer
            ['float', [100, 1.5], '([100, 1.5])::DOUBLE'],
            ['half_float', [100, 1.5], '([100, 1.5])::DOUBLE'],
            ['scaled_float', [100, 1.5], '([100, 1.5])::DOUBLE'],
            ['short', [1, 2], '([1, 2])::INTEGER'],
            ['byte', [1, 2], '([1, 2])::INTEGER'],
          ])(
            'casts the values to the type ES|QL reads a %s field as, with a single predicate for all values',
            (esType, displayedValues, expectedList) => {
              const cascadeQuery = buildCascadeQueryForField(
                fieldMappedAs(esType),
                displayedValues
              );

              assert(cascadeQuery);
              expect(cascadeQuery.esql).toBe(
                `FROM kibana_sample_data_logstsdb | WHERE \`host.name\` == "www.elastic.co" AND MV_INTERSECTS(\`field.under.test\`, ${expectedList})`
              );
            }
          );

          it.each(['keyword', 'constant_keyword', 'wildcard'])(
            'leaves the values of a %s field as they are, since they are already strings',
            (esType) => {
              const cascadeQuery = buildCascadeQueryForField(fieldMappedAs(esType), ['a', 'b']);

              assert(cascadeQuery);
              expect(cascadeQuery.esql).toBe(
                'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(`field.under.test`, ["a", "b"])'
              );
            }
          );

          it('treats a string field the data view reports no ES type for as a string, and ignores any other kind', () => {
            const stringQuery = buildCascadeQueryForField(
              { type: 'string', aggregatable: true, searchable: true },
              ['a']
            );
            const numberQuery = buildCascadeQueryForField(
              { type: 'number', aggregatable: true, searchable: true },
              [1]
            );

            assert(stringQuery);
            assert(numberQuery);
            expect(stringQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(`field.under.test`, ["a"])'
            );
            expect(numberQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co"'
            );
          });

          it('lists the values as they are for a text field that is not aggregatable', () => {
            const cascadeQuery = buildCascadeQueryForField(
              { ...fieldMappedAs('text'), aggregatable: false },
              ['a b']
            );

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(`field.under.test`, ["a b"])'
            );
          });

          it('deduplicates the values the row displays more than once', () => {
            const cascadeQuery = buildCascadeQueryForField(fieldMappedAs('ip'), [
              '10.0.0.1',
              '10.0.0.1',
              '10.0.0.2',
            ]);

            assert(cascadeQuery);
            expect(cascadeQuery.esql).toBe(
              'FROM kibana_sample_data_logstsdb | WHERE `host.name` == "www.elastic.co" AND MV_INTERSECTS(`field.under.test`, (["10.0.0.1", "10.0.0.2"])::IP)'
            );
          });
        });

        it('does not constrain documents for queries that keep the INLINE STATS command', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs | STATS values(tags) BY host.name
            `,
          };

          mockDataViewFields({ 'host.name': keywordField, tags: keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['host.name'],
            nodePathMap: { 'host.name': 'www.elastic.co' },
            nodeAggregatedValues: { 'values(tags)': ['info'] },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            'FROM kibana_sample_data_logs | INLINE STATS VALUES(tags) BY host.name | WHERE `host.name` == "www.elastic.co"'
          );
        });

        it('does not constrain a categorize operation with the values displayed for the row', () => {
          const editorQuery: AggregateQuery = {
            esql: `
              FROM kibana_sample_data_logs | STATS values(tags) BY CATEGORIZE(message)
            `,
          };

          mockDataViewFields({ tags: keywordField });

          const cascadeQuery = constructCascadeQuery({
            query: editorQuery,
            dataView: dataViewMock,
            esqlVariables: [],
            nodeType,
            nodePath: ['CATEGORIZE(message)'],
            nodePathMap: { 'CATEGORIZE(message)': 'some random pattern' },
            nodeAggregatedValues: { 'values(tags)': ['info'] },
          });

          assert(cascadeQuery);
          expect(cascadeQuery.esql).toBe(
            // CATEGORIZE is only available to sources that support INLINE STATS, so the row's
            // aggregates never disagree with the documents behind it
            'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
          );
        });
      });

      describe('function group operations', () => {
        describe('categorize operation', () => {
          it('should throw an error if we attempt to construct a cascade query if the query contains a categorize function with a function argument', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY CATEGORIZE(TO_UPPER(message))
              `,
            };

            const nodePath = ['CATEGORIZE(TO_UPPER(message))'];
            const nodePathMap = { 'CATEGORIZE(TO_UPPER(message))': 'some random pattern' };

            expect(() => {
              constructCascadeQuery({
                query: editorQuery,
                dataView: dataViewMock,
                esqlVariables: [],
                nodeType,
                nodePath,
                nodePathMap,
              });
            }).toThrow();
          });

          it('should construct a valid cascade query for an un-named categorize operation', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                    FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY CATEGORIZE(message)
                  `,
            };

            const nodePath = ['CATEGORIZE(message)'];
            const nodePathMap = { 'CATEGORIZE(message)': 'some random pattern' };

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });

          it('should construct a valid cascade query for a named categorize operation', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                    FROM kibana_sample_data_logs 
                    | WHERE @timestamp <=?_tend and @timestamp >?_tstart
                      | SAMPLE .001
                      | STATS Count=COUNT(*)/.001 BY Pattern=CATEGORIZE(message)
                      | SORT Count DESC
                  `,
            };

            const nodePath = ['Pattern'];
            const nodePathMap = { Pattern: 'some random pattern' };

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE @timestamp <= ?_tend AND @timestamp > ?_tstart | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });

          it('should construct a valid cascade query for an un-named categorize operation with a function as the argument', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY CATEGORIZE(message)
              `,
            };

            const nodePath = ['CATEGORIZE(message)'];
            const nodePathMap = { 'CATEGORIZE(message)': 'some random pattern' };

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });

          it('should construct a valid cascade query for a named categorize operation with a function as the argument', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY Pattern = CATEGORIZE(message)
              `,
            };

            const nodePath = ['Pattern'];
            const nodePathMap = { Pattern: 'some random pattern' };

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });

          it('should construct a valid cascade query for a named categorize operation with a keyword field as the argument', () => {
            const editorQuery: AggregateQuery = {
              esql: `
                FROM kibana_sample_data_logs | STATS var0 = AVG(bytes) BY Pattern = CATEGORIZE(message.keyword)
              `,
            };

            const nodePath = ['Pattern'];
            const nodePathMap = { Pattern: 'some random pattern' };

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables: [],
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });

          it('generates a valid cascade leaf query for a valid stats command that has a parameter value for a grouping option in an un-named categorize function', () => {
            const editorQuery: AggregateQuery = {
              esql: `
               FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(??field)
              `,
            };

            const nodePath = ['CATEGORIZE(??field)'];
            const nodePathMap = { 'CATEGORIZE(??field)': 'some random pattern' };

            const esqlVariables: ESQLControlVariable[] = [
              {
                key: 'field',
                type: ESQLVariableType.FIELDS,
                value: 'message',
              },
            ];

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables,
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });

          it('generates a valid cascade leaf query for a valid stats command that has a parameter value for a grouping option in a named categorize function', () => {
            const editorQuery: AggregateQuery = {
              esql: `
               FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(??field)
              `,
            };

            const nodePath = ['Pattern'];
            const nodePathMap = { Pattern: 'some random pattern' };

            const esqlVariables: ESQLControlVariable[] = [
              {
                key: 'field',
                type: ESQLVariableType.FIELDS,
                value: 'message',
              },
            ];

            const cascadeQuery = constructCascadeQuery({
              query: editorQuery,
              dataView: dataViewMock,
              esqlVariables,
              nodeType,
              nodePath,
              nodePathMap,
            });

            expect(cascadeQuery).toBeDefined();
            expect(cascadeQuery!.esql).toBe(
              'FROM kibana_sample_data_logs | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})'
            );
          });
        });
      });
    });
  });

  describe('appendFilteringWhereClauseForCascadeLayout', () => {
    describe('handling for fields not used in the operating stats command', () => {
      it('appends a filter in where clause in an existing query containing a stats command without a where command', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'from logstash-* | stats var = avg(woof)',
            [],
            dataViewMock,
            'dest',
            'tada!',
            '+',
            'string'
          )
        ).toBe('FROM logstash-* | WHERE dest == "tada!" | STATS var = AVG(woof)');
      });

      it('appends a filter in where clause in an existing query containing a stats command with a where command', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'from logstash-* | where country == "GR" | stats var = avg(woof) ',
            [],
            dataViewMock,
            'dest',
            'tada!',
            '+',
            'string'
          )
        ).toBe(
          'FROM logstash-* | WHERE dest == "tada!" AND country == "GR" | STATS var = AVG(woof)'
        );
      });
    });

    describe('handling for fields used in the operating stats command', () => {
      it('negates a filter in where clause in an existing query containing a stats command without a where command', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            `FROM logstash-* | WHERE \`geo.dest\` == "BT" | SORT @timestamp DESC | LIMIT 10000 | STATS countB = COUNT(bytes) BY geo.dest | SORT countB`,
            [],
            dataViewMock,
            'geo.dest',
            'BT',
            '-',
            'string'
          )
        ).toBe(
          'FROM logstash-* | WHERE `geo.dest` == "BT" | SORT @timestamp DESC | LIMIT 10000 | WHERE `geo.dest` != "BT" | STATS countB = COUNT(bytes) BY geo.dest | SORT countB'
        );
      });

      it("accounts for case where there's a pre-existing where command that references a runtime field created in a previous stats command ", () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'from logstash-* | sort @timestamp desc | limit 10000 | stats countB = count(bytes) by geo.dest | sort countB | where countB > 0',
            [],
            dataViewMock,
            'dest',
            'tada!',
            '+',
            'string'
          )
        ).toBe(
          'FROM logstash-* | WHERE dest == "tada!" | SORT @timestamp DESC | LIMIT 10000 | STATS countB = COUNT(bytes) BY geo.dest | SORT countB | WHERE countB > 0'
        );
      });

      it('handles the case where the field being filtered on is an unnamed function runtime field created by a stats command', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(message), agent.keyword, clientip',
            [],
            dataViewMock,
            'CATEGORIZE(message)',
            'tada!',
            '+',
            'string'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(message), agent.keyword, clientip | WHERE `CATEGORIZE(message)` == "tada!"'
        );
      });

      it('handles the case where the field being filtered on is a named function runtime field created by a stats command', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword, clientip',
            [],
            dataViewMock,
            'Pattern',
            'tada!',
            '+',
            'string'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword, clientip | WHERE Pattern == "tada!"'
        );
      });

      it('handles the case where the field being filtered on is a named function runtime field created by a stats command, followed by other commands', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | WHERE clientip == "177.120.218.48" | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword, clientip  | SORT count DESC',
            [],
            dataViewMock,
            'Pattern',
            'tada!',
            '+',
            'string'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | WHERE clientip == "177.120.218.48" | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword, clientip | WHERE Pattern == "tada!" | SORT count DESC'
        );
      });

      it('handles the case where the field being filtered on is a runtime field created by a stats command, and with another filter from the data source applied there after', () => {
        const initialFilterResult = appendFilteringWhereClauseForCascadeLayout(
          'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword | SORT count DESC',
          [],
          dataViewMock,
          'Pattern',
          'tada!',
          '+',
          'string'
        );

        expect(initialFilterResult).toBe(
          'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword | WHERE Pattern == "tada!" | SORT count DESC'
        );

        expect(
          appendFilteringWhereClauseForCascadeLayout(
            initialFilterResult,
            [],
            dataViewMock,
            'clientip',
            '192.168.1.1',
            '+',
            'string'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | WHERE clientip == "192.168.1.1" | STATS count = COUNT(bytes), average = AVG(memory) BY Pattern = CATEGORIZE(message), agent.keyword | WHERE Pattern == "tada!" | SORT count DESC'
        );
      });

      it('handles the case where the operating stats command references a field from another stats command in its aggregation', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY agent.keyword, extension.keyword | STATS avg = AVG(count) BY agent.keyword',
            [],
            dataViewMock,
            'agent.keyword',
            'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
            '+',
            'string'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | WHERE `agent.keyword` == "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | STATS count = COUNT(*) BY agent.keyword, extension.keyword | STATS avg = AVG(count) BY agent.keyword'
        );
      });

      it('handles filtering on a group field that was declared as an aggregate by a preceding STATS', () => {
        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS x = MAX(bytes) | STATS c = COUNT(*) BY x',
            [],
            dataViewMock,
            'x',
            33,
            '+',
            'integer'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | STATS x = MAX(bytes) | WHERE x == 33 | STATS c = COUNT(*) BY x'
        );
      });
    });

    describe('handling for param fields', () => {
      describe('column field group', () => {
        it("appends filter operation for a param field declared in the stats command column field group using it's param definition value before the driving stats command", () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs  | STATS count = COUNT(bytes), average = AVG(memory) BY ??field | SORT average ASC',
              [
                {
                  key: 'field',
                  type: ESQLVariableType.FIELDS,
                  value: 'message',
                },
              ],
              dataViewMock,
              '??field',
              'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
              '+'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | WHERE message == "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | STATS count = COUNT(bytes), average = AVG(memory) BY ??field | SORT average ASC'
          );
        });

        it("appends a negated filter operation for a param field declared in the stats command column field group using it's param definition value before the driving stats command", () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs  | STATS count = COUNT(bytes), average = AVG(memory) BY ??field | SORT average ASC',
              [
                {
                  key: 'field',
                  type: ESQLVariableType.FIELDS,
                  value: 'message',
                },
              ],
              dataViewMock,
              '??field',
              'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
              '-'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | WHERE message != "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | STATS count = COUNT(bytes), average = AVG(memory) BY ??field | SORT average ASC'
          );
        });

        it('the query generated from a previous filter operation can be used as the input to a subsequent filter operation', () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              appendFilteringWhereClauseForCascadeLayout(
                'FROM kibana_sample_data_logs  | STATS count = COUNT(bytes), average = AVG(memory) BY ??field | SORT average ASC',
                [
                  {
                    key: 'field',
                    type: ESQLVariableType.FIELDS,
                    value: 'message',
                  },
                ],
                dataViewMock,
                '??field',
                'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
                '+'
              ),
              [
                {
                  key: 'field',
                  type: ESQLVariableType.FIELDS,
                  value: 'clientip',
                },
              ],
              dataViewMock,
              '??field',
              '192.168.1.1',
              '+',
              'string'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | WHERE clientip == "192.168.1.1" AND message == "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | STATS count = COUNT(bytes), average = AVG(memory) BY ??field | SORT average ASC'
          );
        });
      });

      describe('function field group', () => {
        it('it correctly handles scenarios where a grouping function has whitespace between the function name and the opening parenthesis', () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE (message) | SORT average ASC',
              [],
              dataViewMock,
              'CATEGORIZE (message)',
              'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
              '+'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(message) | WHERE `CATEGORIZE(message)` == "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | SORT average ASC'
          );
        });

        it("appends filter operation for a param field declared in the stats command function field group using it's param definition value before the driving stats command", () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(??field) | SORT average ASC',
              [
                {
                  key: 'field',
                  type: ESQLVariableType.FIELDS,
                  value: 'message',
                },
              ],
              dataViewMock,
              'CATEGORIZE(??field)',
              'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
              '+'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(??field) | WHERE `CATEGORIZE(??field)` == "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | SORT average ASC'
          );
        });

        it('appends a negated filter operation for a function field derived from a function group with a param argument before the driving stats command', () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(??field) | SORT average ASC',
              [
                {
                  key: 'field',
                  type: ESQLVariableType.FIELDS,
                  value: 'message',
                },
              ],
              dataViewMock,
              'CATEGORIZE(??field)',
              'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
              '-'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY CATEGORIZE(??field) | WHERE `CATEGORIZE(??field)` != "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | SORT average ASC'
          );
        });

        it('appends filter operation for a named function field derived from a function group with a param argument before the driving stats command', () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Named = CATEGORIZE(??field) | SORT average ASC',
              [
                {
                  key: 'field',
                  type: ESQLVariableType.FIELDS,
                  value: 'message',
                },
              ],
              dataViewMock,
              'Named',
              'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)',
              '+'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY Named = CATEGORIZE(??field) | WHERE Named == "Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1; SV1; .NET CLR 1.1.4322)" | SORT average ASC'
          );
        });

        it('uses postfix unary expression when "is_null" filter operation is applied regardless of the selected columns value', () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY clientip | SORT average ASC',
              [],
              dataViewMock,
              'clientip',
              GROUP_NOT_SET_VALUE,
              'is_null'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | WHERE clientip IS NULL | STATS count = COUNT(bytes), average = AVG(memory) BY clientip | SORT average ASC'
          );
        });

        it('uses postfix unary expression when "is_not_null" filter operation is applied regardless of the selected columns value', () => {
          expect(
            appendFilteringWhereClauseForCascadeLayout(
              'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY clientip | SORT average ASC',
              [],
              dataViewMock,
              'clientip',
              GROUP_NOT_SET_VALUE,
              'is_not_null'
            )
          ).toBe(
            'FROM kibana_sample_data_logs | WHERE clientip IS NOT NULL | STATS count = COUNT(bytes), average = AVG(memory) BY clientip | SORT average ASC'
          );
        });
      });
    });

    describe('handling for fields that are not aggregatable', () => {
      it('uses match phrase query when the selected column is a text or keyword field that is not aggregatable', () => {
        // only apply this mock for this test
        jest.spyOn(dataViewMock.fields, 'getByName').mockReturnValueOnce({
          esTypes: ['text', 'keyword'],
          aggregatable: false,
        } as unknown as DataViewField);

        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY tags',
            [],
            dataViewMock,
            'tags',
            'tada!',
            '+',
            'string'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | WHERE MATCH_PHRASE(tags, "tada!") | STATS count = COUNT(bytes), average = AVG(memory) BY tags'
        );
      });

      it('does not wrap IS NULL in match phrase for a non-aggregatable text or keyword field', () => {
        jest.spyOn(dataViewMock.fields, 'getByName').mockReturnValueOnce({
          esTypes: ['text', 'keyword'],
          aggregatable: false,
        } as unknown as DataViewField);

        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY tags',
            [],
            dataViewMock,
            'tags',
            GROUP_NOT_SET_VALUE,
            'is_null'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | WHERE tags IS NULL | STATS count = COUNT(bytes), average = AVG(memory) BY tags'
        );
      });

      it('does not wrap IS NOT NULL in match phrase for a non-aggregatable text or keyword field', () => {
        jest.spyOn(dataViewMock.fields, 'getByName').mockReturnValueOnce({
          esTypes: ['text', 'keyword'],
          aggregatable: false,
        } as unknown as DataViewField);

        expect(
          appendFilteringWhereClauseForCascadeLayout(
            'FROM kibana_sample_data_logs | STATS count = COUNT(bytes), average = AVG(memory) BY tags',
            [],
            dataViewMock,
            'tags',
            GROUP_NOT_SET_VALUE,
            'is_not_null'
          )
        ).toBe(
          'FROM kibana_sample_data_logs | WHERE tags IS NOT NULL | STATS count = COUNT(bytes), average = AVG(memory) BY tags'
        );
      });
    });
  });
});
