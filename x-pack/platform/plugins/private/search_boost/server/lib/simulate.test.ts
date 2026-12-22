/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { BoostProfile, BoostRule } from '../../common/types';
import { getOutrankedByRuleNames, simulateBoost, toSimulationSizes } from './simulate';

const SIZES = { recent: 1, standard: 20, background: 300 };

describe('simulateBoost', () => {
  it('simulates a rule without `is_builtin`, which Elasticsearch rejects', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const rule: BoostRule = {
      name: 'logs',
      index_pattern: 'logs-*',
      boost_profile: 'recent',
      priority: 0,
      is_builtin: false,
    };

    await simulateBoost(client, { rule });

    expect(client.transport.request).toHaveBeenCalledWith(
      {
        method: 'POST',
        path: '/_boost/simulate',
        querystring: { storage_size: true },
        body: {
          rule: { name: 'logs', index_pattern: 'logs-*', boost_profile: 'recent', priority: 0 },
        },
      },
      { signal: undefined }
    );
  });

  it('simulates a profile without `is_builtin`', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const profile: BoostProfile = {
      name: 'recent',
      type: 'data_streams',
      is_builtin: true,
      recent: { min_boost: 1, max_boost: 5, max_age: '1d' },
      standard: { min_boost: 1, max_boost: 2, max_age: '7d' },
      background: { min_boost: 1, max_boost: 1 },
    };

    await simulateBoost(client, { profile });

    const { is_builtin: _, ...expected } = profile;
    expect(client.transport.request).toHaveBeenCalledWith(
      expect.objectContaining({ body: { profile: expected } }),
      expect.anything()
    );
  });
});

describe('toSimulationSizes', () => {
  it('returns the total of each period, and the size of each data stream it applies to', () => {
    expect(
      toSimulationSizes({
        total_storage: { storage_sizes_in_bytes: SIZES },
        data_streams: {
          logs: { storage_sizes_in_bytes: { recent: 1, standard: 0, background: 100 } },
          metrics: { storage_sizes_in_bytes: { recent: 0, standard: 20, background: 200 } },
          traces: {},
        },
      })
    ).toEqual({ periodSizes: SIZES, storageSizes: { logs: 101, metrics: 220 } });
  });

  it('returns the size of each index it applies to', () => {
    expect(
      toSimulationSizes({
        total_storage: { storage_size_in_bytes: 300 },
        indices: { catalog: { storage_size_in_bytes: 100 }, products: {} },
      })
    ).toEqual({ periodSizes: undefined, storageSizes: { catalog: 100 } });
  });

  it('leaves out an index that could not be sized', () => {
    expect(
      toSimulationSizes({
        total_storage: { storage_size_in_bytes: 100 },
        indices: {
          catalog: { storage_size_in_bytes: 100 },
          products: { storage_size_error: { reason: 'timeout' } },
        },
      })
    ).toEqual({ periodSizes: undefined, storageSizes: { catalog: 100 } });
  });

  it('returns zero for each period when nothing applies', () => {
    const zero = { recent: 0, standard: 0, background: 0 };

    expect(
      toSimulationSizes({ total_storage: { storage_sizes_in_bytes: zero }, data_streams: {} })
    ).toEqual({ periodSizes: zero, storageSizes: {} });
  });

  it('leaves out the periods when a data stream could not be sized, since the total is partial', () => {
    expect(
      toSimulationSizes({
        total_storage: { storage_sizes_in_bytes: SIZES },
        data_streams: {
          logs: { storage_sizes_in_bytes: SIZES },
          metrics: { storage_size_error: { reason: 'timeout' } },
        },
      })
    ).toEqual({ periodSizes: undefined, storageSizes: { logs: 321 } });
  });

  it('returns no sizes when nothing could be sized', () => {
    expect(
      toSimulationSizes({ total_storage: { error: { reason: 'missing privileges' } } })
    ).toEqual({ periodSizes: undefined, storageSizes: {} });
  });
});

describe('getOutrankedByRuleNames', () => {
  it('names the rule that applies to each match a higher-ranked rule outranks', () => {
    expect(
      getOutrankedByRuleNames(
        {
          indices: {
            catalog: { matches: [{ name: 'draft' }, { name: 'default_indices' }] },
            products: { matches: [{ name: 'products' }, { name: 'draft' }] },
          },
          data_streams: { logs: { matches: [{ name: 'logs' }, { name: 'draft' }] } },
        },
        'draft'
      )
    ).toEqual({ products: 'products', logs: 'logs' });
  });
});
