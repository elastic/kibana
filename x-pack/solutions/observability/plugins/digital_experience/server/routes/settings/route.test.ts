/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { SETTINGS_GET_ENDPOINT, SETTINGS_SAVE_ENDPOINT, settingsRouteRepository } from './route';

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
    isCrossProjectSearch = false,
  }: {
    params?: Record<string, unknown>;
    /** The settings saved before the request. */
    saved: { useAllRemoteClusters: boolean; selectedRemoteClusters: string[] };
    canManage?: boolean;
    /** Whether requests are privilege-checked: without security `authzResult` is not set. */
    hasSecurity?: boolean;
    isCrossProjectSearch?: boolean;
  }
) => {
  const coreContext = coreMock.createRequestHandlerContext();
  coreContext.featureFlags.getBooleanValue.mockResolvedValue(true);
  coreContext.savedObjects.client.get.mockResolvedValue({ attributes: saved } as never);
  coreContext.savedObjects.client.create.mockImplementation(
    async (_type, attributes) => ({ attributes }) as never
  );
  coreContext.elasticsearch.client.asInternalUser.cluster.remoteInfo.mockResolvedValue(
    REMOTE_INFO as never
  );
  const handler = settingsRouteRepository[endpoint].handler as unknown as (
    resources: unknown
  ) => Promise<{ remoteClusters: Array<{ name: string }> }>;
  return {
    coreContext,
    result: handler({
      params,
      context: { core: Promise.resolve(coreContext) },
      request: hasSecurity ? { authzResult: { manage_digital_experience: canManage } } : {},
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => isCrossProjectSearch,
      getCpsScopedClient: async () => coreContext.elasticsearch.client,
    }),
  };
};

const names = (response: { remoteClusters: Array<{ name: string }> }) =>
  response.remoteClusters.map(({ name }) => name);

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
