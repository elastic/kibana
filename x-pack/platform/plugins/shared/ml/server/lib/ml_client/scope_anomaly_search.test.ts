/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { scopeAnomalySearchToJobIds } from './scope_anomaly_search';

const otherJobQuery: estypes.QueryDslQueryContainer = { term: { job_id: 'other_space_job' } };

const scopedQuery = (
  jobIds: string[],
  query?: estypes.QueryDslQueryContainer
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [{ terms: { job_id: jobIds } }],
    ...(query !== undefined ? { must: [query] } : {}),
  },
});

describe('scopeAnomalySearchToJobIds', () => {
  describe('scoping', () => {
    it('wraps the query in a filter on the supplied job IDs', () => {
      expect(
        scopeAnomalySearchToJobIds({ size: 10, query: otherJobQuery, aggs: {} }, ['job_1', 'job_2'])
      ).toEqual({
        size: 10,
        aggs: {},
        query: scopedQuery(['job_1', 'job_2'], otherJobQuery),
      });
    });

    it('adds a job ID filter when there is no query', () => {
      expect(scopeAnomalySearchToJobIds({ size: 0 }, ['job_1'])).toEqual({
        size: 0,
        query: scopedQuery(['job_1']),
      });
    });

    it('matches no documents when no job IDs are supplied', () => {
      expect(scopeAnomalySearchToJobIds({ query: otherJobQuery }, [])).toEqual({
        query: scopedQuery([], otherJobQuery),
      });
    });

    it('moves a legacy body to the top level and scopes its query', () => {
      const searchParams = {
        body: { size: 0, query: otherJobQuery },
      } as unknown as estypes.SearchRequest;

      expect(scopeAnomalySearchToJobIds(searchParams, ['job_1'])).toEqual({
        size: 0,
        query: scopedQuery(['job_1'], otherJobQuery),
      });
    });

    it('leaves a single scoped query when a legacy body and a top level query are both supplied', () => {
      const searchParams = {
        query: { match_all: {} },
        body: { query: otherJobQuery },
      } as unknown as estypes.SearchRequest;

      expect(scopeAnomalySearchToJobIds(searchParams, ['job_1'])).toEqual({
        query: scopedQuery(['job_1'], otherJobQuery),
      });
    });

    it('does not modify the original request', () => {
      const searchParams: estypes.SearchRequest = { query: otherJobQuery };
      scopeAnomalySearchToJobIds(searchParams, ['job_1']);

      expect(searchParams).toEqual({ query: otherJobQuery });
    });
  });

  describe('validation', () => {
    it('accepts a request with nested aggregations', () => {
      expect(() =>
        scopeAnomalySearchToJobIds(
          {
            query: otherJobQuery,
            aggs: {
              by_job: {
                terms: { field: 'job_id' },
                aggs: { max_score: { max: { field: 'record_score' } } },
              },
            },
          },
          ['job_1']
        )
      ).not.toThrow();
    });

    it.each(['suggest', 'retriever', 'knn', 'rank', 'sub_searches', 'pit'])(
      'rejects a request containing %s',
      (option) => {
        const searchParams = { [option]: {} } as estypes.SearchRequest;
        expect(() => scopeAnomalySearchToJobIds(searchParams, ['job_1'])).toThrow(
          `Unsupported search options: ${option}`
        );
      }
    );

    it('rejects a global aggregation', () => {
      expect(() =>
        scopeAnomalySearchToJobIds({ aggs: { all: { global: {}, aggs: {} } } }, ['job_1'])
      ).toThrow('Global aggregations are not supported');
    });

    it('rejects a nested global aggregation', () => {
      expect(() =>
        scopeAnomalySearchToJobIds(
          {
            aggregations: {
              by_job: { terms: { field: 'job_id' }, aggs: { all: { global: {} } } },
            },
          },
          ['job_1']
        )
      ).toThrow('Global aggregations are not supported');
    });

    it('validates the contents of a legacy body', () => {
      const searchParams = { body: { suggest: {} } } as unknown as estypes.SearchRequest;
      expect(() => scopeAnomalySearchToJobIds(searchParams, ['job_1'])).toThrow(
        'Unsupported search options: suggest'
      );
    });

    it('rejects a request with a string body', () => {
      expect(() =>
        scopeAnomalySearchToJobIds({ body: '{"query":{"match_all":{}}}' }, ['job_1'])
      ).toThrow('Invalid search request body');
    });

    it('rejects a request which is not an object', () => {
      expect(() =>
        scopeAnomalySearchToJobIds(null as unknown as estypes.SearchRequest, ['job_1'])
      ).toThrow('Invalid search request');
    });
  });
});
