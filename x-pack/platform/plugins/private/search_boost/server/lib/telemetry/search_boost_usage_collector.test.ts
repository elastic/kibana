/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { createUsageCollectionSetupMock } from '@kbn/usage-collection-plugin/server/mocks';
import type { BoostProfile, BoostRule } from '../../../common/types';
import {
  collectSearchBoostTelemetry,
  registerSearchBoostUsageCollector,
} from './search_boost_usage_collector';
import { searchBoostSchema } from './schema';

const indicesProfile = (name: string, is_builtin: boolean, min = 1, max = 2): BoostProfile => ({
  name,
  is_builtin,
  type: 'indices',
  min_boost: min,
  max_boost: max,
});

const dataStreamsProfile = (name: string, is_builtin: boolean, maxAge = '7d'): BoostProfile => ({
  name,
  is_builtin,
  type: 'data_streams',
  recent: { min_boost: 4, max_boost: 8, max_age: '1d' },
  standard: { min_boost: 2, max_boost: 4, max_age: maxAge },
  background: { min_boost: 1, max_boost: 2 },
});

const rule = (
  name: string,
  boost_profile: string,
  is_builtin = false,
  priority = 1
): BoostRule => ({
  name,
  boost_profile,
  index_pattern: `${name}*`,
  priority,
  is_builtin,
});

describe('search boost telemetry', () => {
  it('summarizes builtin defaults', () => {
    const result = collectSearchBoostTelemetry(
      [
        indicesProfile('default_indices', true),
        dataStreamsProfile('default_data_streams_7d', true),
      ],
      [
        rule('default_i', 'default_indices', true),
        rule('default_ds', 'default_data_streams_7d', true),
      ]
    );
    expect(result.default_profiles).toEqual({
      indices: 'builtin',
      data_streams: 'builtin',
    });
    expect(result.indices_rules.count).toBe(1);
    expect(result.data_streams_rules.count).toBe(1);
  });

  it('recognizes custom and converted defaults', () => {
    const result = collectSearchBoostTelemetry(
      [indicesProfile('mine', false), dataStreamsProfile('_converted_ds', false)],
      [rule('default_i', 'mine', true), rule('default_ds', '_converted_ds', true)]
    );
    expect(result.default_profiles).toEqual({
      indices: 'custom',
      data_streams: 'converted',
    });
  });

  it('counts rules per type and ignores rules without a profile', () => {
    const result = collectSearchBoostTelemetry(
      [indicesProfile('a', false, 1, 3), indicesProfile('b', false, 3, 5)],
      [rule('r1', 'a'), rule('r2', 'b'), rule('r3', 'missing')]
    );
    expect(result.default_profiles).toEqual({
      indices: 'none',
      data_streams: 'none',
    });
    expect(result.indices_rules).toEqual({ count: 2 });
    expect(result.data_streams_rules).toEqual({ count: 0 });
  });

  describe('collector', () => {
    const setup = () => {
      const usageCollection = createUsageCollectionSetupMock();
      const logger = loggingSystemMock.createLogger();
      registerSearchBoostUsageCollector(usageCollection, logger);
      const options = usageCollection.makeUsageCollector.mock.calls[0][0];
      return { usageCollection, logger, options };
    };

    it('registers the collector with its schema', () => {
      const { usageCollection, options } = setup();
      expect(options.type).toBe('search_boost');
      expect(options.schema).toBe(searchBoostSchema);
      expect(usageCollection.registerCollector).toHaveBeenCalledTimes(1);
    });

    it('reads _boost/profile and _boost/rule', async () => {
      const { options } = setup();
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.transport.request.mockImplementation((async ({ path }: { path: string }) =>
        path === '/_boost/profile'
          ? { default_indices: indicesProfile('default_indices', true) }
          : {
              default_i: rule('default_i', 'default_indices', true),
            }) as never);

      const result = await options.fetch.call({} as never, { esClient } as never);

      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'GET',
        path: '/_boost/profile',
      });
      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'GET',
        path: '/_boost/rule',
      });
      expect(result).toMatchObject({
        default_profiles: { indices: 'builtin' },
      });
    });

    it('logs and rethrows when Elasticsearch fails', async () => {
      const { options, logger } = setup();
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.transport.request.mockRejectedValue(new Error('boom'));
      await expect(options.fetch.call({} as never, { esClient } as never)).rejects.toThrow('boom');
      expect(logger.error).toHaveBeenCalled();
    });
  });
});
