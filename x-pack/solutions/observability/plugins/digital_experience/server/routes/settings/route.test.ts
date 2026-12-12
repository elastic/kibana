/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  SETTINGS_CLUSTERS_STATUS_ENDPOINT,
  SETTINGS_GET_ENDPOINT,
  SETTINGS_SAVE_ENDPOINT,
  settingsRouteRepository,
} from './route';

type Endpoint = keyof typeof settingsRouteRepository;

const REMOTE_INFO = {
  'eu-west': { connected: true },
  'us-east': { connected: false },
  'ap-south': { connected: true },
};

const runHandler = (
  endpoint: Endpoint,
  {
    params = {},
    saved,
    canManage = true,
    hasSecurity = true,
    remoteInfoFails = false,
    searchFails = false,
    isCrossProjectSearch = false,
  }: {
    params?: Record<string, unknown>;
    /** The settings saved before the request. */
    saved: { useAllRemoteClusters: boolean; selectedRemoteClusters: string[] };
    canManage?: boolean;
    /** Whether requests are privilege-checked: without security `authzResult` is not set. */
    hasSecurity?: boolean;
    /** `_remote/info` can't be read. */
    remoteInfoFails?: boolean;
    /** The probe of the clusters, as the user, throws. */
    searchFails?: boolean;
    isCrossProjectSearch?: boolean;
  }
) => {
  const coreContext = coreMock.createRequestHandlerContext();
  coreContext.featureFlags.getBooleanValue.mockResolvedValue(true);
  coreContext.savedObjects.client.get.mockResolvedValue({ attributes: saved } as never);
  coreContext.savedObjects.client.create.mockImplementation(
    async (_type, attributes) => ({ attributes }) as never
  );
  if (remoteInfoFails) {
    coreContext.elasticsearch.client.asInternalUser.cluster.remoteInfo.mockRejectedValue(
      new Error('boom')
    );
  } else {
    coreContext.elasticsearch.client.asInternalUser.cluster.remoteInfo.mockResolvedValue(
      REMOTE_INFO as never
    );
  }
  // The probe as the user: every cluster answers, but `us-east`, which fails for this user.
  coreContext.elasticsearch.client.asCurrentUser.search.mockResolvedValue({
    _clusters: {
      details: {
        'eu-west': { status: 'successful', _shards: { total: 1 } },
        'us-east': { status: 'failed', _shards: { total: 0 } },
        'ap-south': { status: 'successful', _shards: { total: 1 } },
      },
    },
  } as never);
  if (searchFails) {
    coreContext.elasticsearch.client.asCurrentUser.search.mockRejectedValue(new Error('boom'));
  }
  const handler = settingsRouteRepository[endpoint].handler as unknown as (
    resources: unknown
  ) => Promise<{
    remoteClusters?: Array<{ name: string }>;
    clusters: Array<{ name: string; isConnected: boolean }>;
  }>;
  return {
    coreContext,
    result: handler({
      params,
      context: { core: Promise.resolve(coreContext) },
      request: {
        events: { aborted$: NEVER },
        ...(hasSecurity
          ? { authzResult: { manage_digital_experience_remote_clusters: canManage } }
          : {}),
      },
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => isCrossProjectSearch,
      getCpsScopedClient: async () => coreContext.elasticsearch.client,
    }),
  };
};

const names = (response: { remoteClusters?: Array<{ name: string }> }) =>
  (response.remoteClusters ?? []).map(({ name }) => name);

const bodySchemaOf = () =>
  (
    settingsRouteRepository[SETTINGS_SAVE_ENDPOINT].params as unknown as {
      shape: { body: { safeParse: (body: unknown) => { success: boolean } } };
    }
  ).shape.body;

describe('GET /internal/digital_experience/settings', () => {
  it('lists every remote cluster to pick from for who can change the settings', async () => {
    const { result } = runHandler(SETTINGS_GET_ENDPOINT, {
      saved: { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west'] },
    });

    expect(names(await result)).toEqual(['eu-west', 'us-east', 'ap-south']);
  });

  it('lists every remote cluster to pick from without security, where there is no privilege check and anyone can save', async () => {
    const { result } = runHandler(SETTINGS_GET_ENDPOINT, {
      saved: { useAllRemoteClusters: false, selectedRemoteClusters: [] },
      hasSecurity: false,
    });

    expect(names(await result)).toEqual(['eu-west', 'us-east', 'ap-south']);
  });

  it('lists only the selected clusters for who can only read, not the rest of the remote clusters', async () => {
    const { result } = runHandler(SETTINGS_GET_ENDPOINT, {
      saved: { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'gone'] },
      canManage: false,
    });

    expect(names(await result)).toEqual(['eu-west']);
  });

  it('lists none for who can only read when every remote cluster is searched, as the views need no names', async () => {
    const { result } = runHandler(SETTINGS_GET_ENDPOINT, {
      saved: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
      canManage: false,
    });

    expect(names(await result)).toEqual([]);
  });
});

describe('GET /internal/digital_experience/settings without the remote clusters', () => {
  it('leaves them out when they can not be read, as unknown and not as none', async () => {
    const { result } = runHandler(SETTINGS_GET_ENDPOINT, {
      saved: { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west'] },
      remoteInfoFails: true,
    });

    expect((await result).remoteClusters).toBeUndefined();
  });
});

describe('GET /internal/digital_experience/settings/clusters', () => {
  const all = { useAllRemoteClusters: true, selectedRemoteClusters: [] as string[] };
  const statusOf = async (options: { canManage: boolean; saved: typeof all }) =>
    (await runHandler(SETTINGS_CLUSTERS_STATUS_ENDPOINT, options).result).clusters.map(
      ({ name, isConnected }) => `${name}:${isConnected}`
    );

  it('names every remote cluster for who can change the settings, the ones they cannot search too', async () => {
    expect(await statusOf({ canManage: true, saved: all })).toEqual([
      'eu-west:true',
      'us-east:false',
      'ap-south:true',
    ]);
  });

  it('names only the clusters the own search reached for who only reads, with every cluster searched', async () => {
    expect(await statusOf({ canManage: false, saved: all })).toEqual([
      'eu-west:true',
      'ap-south:true',
    ]);
  });

  it('names none to who only reads when the own search fails, since no cluster was reached, but every one to who can change the settings', async () => {
    const run = (canManage: boolean) =>
      runHandler(SETTINGS_CLUSTERS_STATUS_ENDPOINT, { canManage, saved: all, searchFails: true })
        .result;

    expect((await run(false)).clusters).toEqual([]);
    expect((await run(true)).clusters.map(({ name }) => name)).toEqual([
      'eu-west',
      'us-east',
      'ap-south',
    ]);
  });

  it('names the selected clusters to who only reads, whether or not they can be searched', async () => {
    expect(
      await statusOf({
        canManage: false,
        saved: { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'us-east'] },
      })
    ).toEqual(['eu-west:true', 'us-east:false']);
  });
});

describe('PUT /internal/digital_experience/settings', () => {
  const body = { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west'] };

  it('saves the selection', async () => {
    const { result, coreContext } = runHandler(SETTINGS_SAVE_ENDPOINT, {
      params: { body },
      saved: body,
    });

    expect(names(await result)).toEqual(['eu-west', 'us-east', 'ap-south']);
    expect(coreContext.savedObjects.client.create).toHaveBeenCalled();
  });

  it('rejects a selection under cross-project search, which chooses nothing and would kick in once it is turned off', async () => {
    const { result, coreContext } = runHandler(SETTINGS_SAVE_ENDPOINT, {
      params: { body },
      saved: body,
      isCrossProjectSearch: true,
    });

    await expect(result).rejects.toMatchObject({ output: { statusCode: 400 } });
    expect(coreContext.savedObjects.client.create).not.toHaveBeenCalled();
  });

  it.each([
    ['a comma, which adds an index to the search', 'foo,logs-*'],
    ['a wildcard', 'eu-*'],
    ['a colon', 'eu:west'],
    ['a leading dash, an exclusion', '-eu-west'],
    ['a space', 'eu west'],
  ])('does not take a name with %s', (_reason, name) => {
    expect(
      bodySchemaOf().safeParse({ useAllRemoteClusters: false, selectedRemoteClusters: [name] })
        .success
    ).toBe(false);
  });

  it.each(['eu-west', 'eu_west', 'eu.west', 'EU1'])('takes the name %s', (name) => {
    expect(
      bodySchemaOf().safeParse({ useAllRemoteClusters: false, selectedRemoteClusters: [name] })
        .success
    ).toBe(true);
  });
});
