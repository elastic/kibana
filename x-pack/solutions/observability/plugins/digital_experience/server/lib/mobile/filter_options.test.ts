/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { LOCAL_INDICES } from '../../../common/indices';
import type { MobileFilters } from '../../../common/mobile/mobile_filters';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../create_digital_experience_traced_es_client.test_helpers';
import { getMobileFilterOptions, toFilterOptions, type FilterOptionRow } from './filter_options';
import { SESSION_FILTER_FIELDS, mobileSessionSummaries } from './summary_queries';

const rows = (values: Array<Partial<FilterOptionRow>>) => values as FilterOptionRow[];

describe('toFilterOptions', () => {
  it('lists the values of the rows in their order, with their count', () => {
    expect(
      toFilterOptions(
        'network',
        rows([
          { value: 'wifi', count: 7 },
          { value: 'cell', count: 3 },
          { value: null, count: 2 },
          { value: '', count: 1 },
        ])
      )
    ).toEqual([
      { key: 'wifi', count: 7 },
      { key: 'cell', count: 3 },
    ]);
  });

  it('counts 0 for a value whose count is missing', () => {
    expect(toFilterOptions('os', rows([{ value: 'iOS' }]))).toEqual([{ key: 'iOS', count: 0 }]);
  });

  it('keeps the releases in the order of the query, which sorts them as versions', () => {
    expect(
      toFilterOptions(
        'release',
        rows([
          { value: '2.0.0', count: 1 },
          { value: '2.0.0-rc.1', count: 9 },
          { value: 'debug', count: 5 },
        ])
      ).map(({ key }) => key)
    ).toEqual(['2.0.0', '2.0.0-rc.1', 'debug']);
  });

  it('leaves out a value longer than the filter accepts', () => {
    expect(
      toFilterOptions(
        'os',
        rows([
          { value: 'x'.repeat(65), count: 1 },
          { value: 'x'.repeat(64), count: 2 },
        ])
      )
    ).toEqual([{ key: 'x'.repeat(64), count: 2 }]);
  });

  it('measures Unicode values in code points, as the options query does before its limit', () => {
    const supplementary = '😀';
    const tooLong = supplementary.repeat(257);
    const valid = supplementary.repeat(256);
    expect(
      toFilterOptions(
        'device',
        rows([
          ...Array.from({ length: 100 }, () => ({ value: tooLong, count: 2 })),
          { value: valid, count: 1 },
        ])
      )
    ).toEqual([{ key: valid, count: 1 }]);
  });

  it('leaves out an OS version without a numeric major, which the filter could not match', () => {
    expect(
      toFilterOptions(
        'osVersion',
        rows([
          { value: 'iOS 18', count: 4 },
          { value: 'iOS beta', count: 1 },
        ])
      )
    ).toEqual([{ key: 'iOS 18', count: 4 }]);
  });
});

describe('getMobileFilterOptions', () => {
  const optionsOf = async (filters: MobileFilters) => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([{ value: 'iOS', count: 3 }]));
    const scopeOf = jest.fn((otherFilters: MobileFilters): estypes.QueryDslQueryContainer => ({
      bool: { filter: [{ term: { scope: JSON.stringify(otherFilters) } }] },
    }));
    const options = await getMobileFilterOptions({
      esClient,
      operationName: 'get_mobile_filter_options',
      sourceOf: () => mobileSessionSummaries(LOCAL_INDICES),
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
      filters,
      scopeOf,
    });
    return { options, scopeOf, requests: client.esql.query.mock.calls.map(([request]) => request) };
  };

  it('reads the options of every filter, one query each', async () => {
    const { options, requests } = await optionsOf({});

    expect(Object.keys(options)).toEqual([
      'release',
      'os',
      'osVersion',
      'device',
      'network',
      'country',
      'screen',
    ]);
    expect(requests).toHaveLength(7);
    expect(options.os).toEqual([{ key: 'iOS', count: 3 }]);
  });

  it("pipes each filter's query onto its own source, not onto another filter's", async () => {
    const { requests } = await optionsOf({});

    requests.forEach(({ query }) => expect(String(query).match(/\| STATS /g)).toHaveLength(1));
  });

  it('narrows each filter by the other filters, but not by its own', async () => {
    const os = [{ value: 'iOS', exclude: false }];
    const network = [{ value: 'cell', exclude: true }];
    const { scopeOf } = await optionsOf({ os, network });

    const scopes = scopeOf.mock.calls.map(([otherFilters]) => otherFilters);
    expect(scopes).toContainEqual({ network });
    expect(scopes).toContainEqual({ os });
    expect(scopes.filter((scope) => scope.os && scope.network)).toHaveLength(5);
  });
});
