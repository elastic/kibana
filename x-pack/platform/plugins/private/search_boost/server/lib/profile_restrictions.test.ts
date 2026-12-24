/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { ALL_PRIVATE_FIELD_ACCESS } from '../../common/profile_restrictions';
import type { ProfileRestrictionsSettingsResponse } from './profile_restrictions';
import { getProfileFieldAccess, toProfileRestrictions } from './profile_restrictions';

const settings = (restrictions: {
  public?: string[];
  read_only?: string[];
}): ProfileRestrictionsSettingsResponse['defaults'] => ({
  serverless: { search: { boost_profile: { restrictions } } },
});

describe('toProfileRestrictions', () => {
  it('reads both lists', () => {
    expect(
      toProfileRestrictions({
        defaults: settings({ public: ['indices.min_boost'], read_only: ['indices.prewarm'] }),
      })
    ).toEqual({ public: ['indices.min_boost'], read_only: ['indices.prewarm'] });
  });

  it('takes transient settings over persistent ones over defaults', () => {
    expect(
      toProfileRestrictions({
        transient: settings({ public: ['indices.pinned'] }),
        persistent: settings({ public: ['indices.prewarm'], read_only: ['indices.min_boost'] }),
        defaults: settings({ public: [], read_only: [] }),
      })
    ).toEqual({ public: ['indices.pinned'], read_only: ['indices.min_boost'] });
  });

  it('reads an empty list when nothing is set', () => {
    expect(toProfileRestrictions({})).toEqual({ public: [], read_only: [] });
  });
});

describe('getProfileFieldAccess', () => {
  it('reads the cluster settings with their defaults and resolves them', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.cluster.getSettings.mockResolvedValue({
      persistent: {},
      transient: {},
      defaults: settings({ public: ['indices.min_boost'], read_only: [] }),
    } as never);

    const access = await getProfileFieldAccess(client);

    expect(client.cluster.getSettings).toHaveBeenCalledWith({
      include_defaults: true,
      filter_path: '*.serverless.search.boost_profile.restrictions',
    });
    expect(access.indices.min_boost).toBe('public');
    expect(access.indices.max_boost).toBe('private');
  });

  it('makes every field private for an empty response, as filter_path leaves it', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.cluster.getSettings.mockResolvedValue({} as never);

    expect(await getProfileFieldAccess(client)).toEqual(ALL_PRIVATE_FIELD_ACCESS);
  });
});
