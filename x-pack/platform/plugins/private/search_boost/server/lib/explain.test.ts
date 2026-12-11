/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { BoostProfile } from '../../common/types';
import { explainBoost, toExplanations } from './explain';

const PROFILES: BoostProfile[] = [
  {
    name: 'fast',
    type: 'indices',
    is_builtin: false,
    min_boost: 1,
    max_boost: 5,
    availability: 'base',
    prewarm: false,
    pinned: false,
  },
  {
    name: 'recent',
    type: 'data_streams',
    is_builtin: false,
    recent: { min_boost: 1, max_boost: 5, max_age: '1d' },
    standard: { min_boost: 1, max_boost: 2, max_age: '7d' },
    background: { min_boost: 1, max_boost: 1 },
  },
];

const rules = (...names: string[]) => names.map((name) => ({ name }));

describe('explainBoost', () => {
  it('explains every index and data stream', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.transport.request.mockResolvedValue({});

    await explainBoost(client);

    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_boost/explain',
    });
  });
});

describe('toExplanations', () => {
  it('lists the rules matching each index and data stream, typed by the profile that applies', () => {
    expect(
      toExplanations(
        {
          catalog: { boost_profile: 'fast', matches: rules('catalog', 'default_indices') },
          logs: { boost_profile: 'recent', matches: rules('logs', 'default_data_streams') },
        },
        PROFILES
      )
    ).toEqual([
      { name: 'catalog', type: 'indices', matchedRuleNames: ['catalog', 'default_indices'] },
      { name: 'logs', type: 'data_streams', matchedRuleNames: ['logs', 'default_data_streams'] },
    ]);
  });

  it('leaves out backing and failure indices, which name their data stream', () => {
    expect(
      toExplanations(
        {
          logs: { boost_profile: 'recent', matches: rules('logs'), data_stream: 'logs' },
          '.ds-logs-2026.12.02-000001': {
            boost_profile: 'recent',
            matches: rules('logs'),
            data_stream: 'logs',
          },
          '.fs-logs-2026.12.02-000002': {
            boost_profile: 'recent',
            matches: rules('logs'),
            data_stream: 'logs',
          },
          '.hidden-index': { boost_profile: 'fast', matches: rules('default_indices') },
        },
        PROFILES
      ).map(({ name }) => name)
    ).toEqual(['logs', '.hidden-index']);
  });

  it('leaves out what no rule applies to, or whose profile is unknown', () => {
    expect(
      toExplanations(
        {
          unmatched: { matches: [] },
          orphan: { boost_profile: 'deleted', matches: rules('orphan') },
        },
        PROFILES
      )
    ).toEqual([]);
  });
});
