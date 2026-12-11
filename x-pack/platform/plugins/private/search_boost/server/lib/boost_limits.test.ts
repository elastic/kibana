/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { BoostLimitsSettingsResponse } from './boost_limits';
import { getBoostLimits, toBoostLimits } from './boost_limits';

const settings = (
  limits: Record<string, Record<string, string>>
): BoostLimitsSettingsResponse['defaults'] => ({
  serverless: { search: { boost_profile: { boost_range_limits: limits } } },
});

describe('toBoostLimits', () => {
  it('reads the limits of each type, leaving out a max multiple of 0', () => {
    expect(
      toBoostLimits({
        defaults: settings({
          indices: { min: '0.0', max: '5000.0', max_multiple: '0' },
          data_streams: { min: '1.0', max: '1.0', max_multiple: '0' },
        }),
      })
    ).toStrictEqual({
      indices: { minBoost: 0, maxBoost: 5000 },
      data_streams: { minBoost: 1, maxBoost: 1 },
    });
  });

  it('reads the max multiple as the highest ratio of max boost to min boost', () => {
    expect(
      toBoostLimits({
        defaults: settings({ indices: { min: '1.0', max: '20.0', max_multiple: '4' } }),
      }).indices
    ).toStrictEqual({ minBoost: 1, maxBoost: 20, maxRatio: 4 });
  });

  it('reads whether boosts must be whole numbers, for each type', () => {
    expect(
      toBoostLimits({
        defaults: settings({
          indices: { min: '1.0', max: '20.0', integers_only: 'true' },
          data_streams: { min: '1.0', max: '10.0', integers_only: 'false' },
        }),
      })
    ).toStrictEqual({
      indices: { minBoost: 1, maxBoost: 20, integersOnly: true },
      data_streams: { minBoost: 1, maxBoost: 10 },
    });
  });

  it('prefers transient settings over persistent ones, and those over defaults', () => {
    expect(
      toBoostLimits({
        transient: settings({ indices: { max: '20.0' } }),
        persistent: settings({ indices: { min: '1.0', max: '50.0' } }),
        defaults: settings({ indices: { min: '0.0', max: '5000.0', max_multiple: '0' } }),
      }).indices
    ).toStrictEqual({ minBoost: 1, maxBoost: 20 });
  });

  it('falls back to the Elasticsearch defaults when a limit is missing', () => {
    expect(toBoostLimits({})).toStrictEqual({
      indices: { minBoost: 0, maxBoost: 5000 },
      data_streams: { minBoost: 0, maxBoost: 5000 },
    });
  });
});

describe('getBoostLimits', () => {
  it('reads only the boost limits, defaults included', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.cluster.getSettings.mockResolvedValue({
      persistent: {},
      transient: {},
      defaults: settings({ indices: { min: '1.0', max: '20.0', max_multiple: '0' } }),
    });

    expect((await getBoostLimits(client)).indices).toStrictEqual({ minBoost: 1, maxBoost: 20 });
    expect(client.cluster.getSettings).toHaveBeenCalledWith({
      include_defaults: true,
      filter_path: '*.serverless.search.boost_profile.boost_range_limits',
    });
  });
});
