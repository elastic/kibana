/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IClusterClient, KibanaRequest } from '@kbn/core/server';
import { getApiKeyCreation } from './get_api_key_creation';

describe('getApiKeyCreation', () => {
  const request = {} as KibanaRequest;

  const createClient = ({
    authenticate,
    getApiKey,
  }: {
    authenticate: jest.Mock;
    getApiKey?: jest.Mock;
  }) => {
    const security = { authenticate, getApiKey: getApiKey ?? jest.fn() };
    const asScoped = jest.fn().mockReturnValue({ asCurrentUser: { security } });
    return { client: { asScoped } as unknown as IClusterClient, asScoped, security };
  };

  const esKeyAuthentication = {
    authentication_type: 'api_key',
    api_key: { id: 'key-1', name: 'task key', managed_by: 'elasticsearch' },
  };

  it('asks Elasticsearch as the key itself and returns when the key was created', async () => {
    const { client, asScoped, security } = createClient({
      authenticate: jest.fn().mockResolvedValue(esKeyAuthentication),
      getApiKey: jest.fn().mockResolvedValue({ api_keys: [{ id: 'key-1', creation: 1234 }] }),
    });

    await expect(getApiKeyCreation(request, client)).resolves.toBe(1234);

    // Only the key's own request can read its own details. The internal user cannot.
    expect(asScoped).toHaveBeenCalledWith(request);
    expect(security.getApiKey).toHaveBeenCalledWith({ id: 'key-1' });
  });

  it.each([
    ['the request is not authenticated with an API key', { authentication_type: 'realm' }],
    [
      'the key is not managed by Elasticsearch',
      {
        authentication_type: 'api_key',
        api_key: { id: 'key-1', name: 'task key', managed_by: 'cloud' },
      },
    ],
    ['the response carries no key id', { authentication_type: 'api_key', api_key: {} }],
  ])('has no answer when %s', async (_name, authentication) => {
    const { client, security } = createClient({
      authenticate: jest.fn().mockResolvedValue(authentication),
    });

    await expect(getApiKeyCreation(request, client)).resolves.toBeUndefined();
    expect(security.getApiKey).not.toHaveBeenCalled();
  });

  it.each([
    ['returns another key', { api_keys: [{ id: 'other-key', creation: 1 }] }],
    ['returns no key', { api_keys: [] }],
    ['returns a key without a creation time', { api_keys: [{ id: 'key-1' }] }],
  ])('has no answer when Elasticsearch %s', async (_name, response) => {
    const { client } = createClient({
      authenticate: jest.fn().mockResolvedValue(esKeyAuthentication),
      getApiKey: jest.fn().mockResolvedValue(response),
    });

    await expect(getApiKeyCreation(request, client)).resolves.toBeUndefined();
  });

  it('has no answer instead of throwing when Elasticsearch rejects the request', async () => {
    const { client } = createClient({
      authenticate: jest.fn().mockRejectedValue(new Error('unauthorized')),
    });

    await expect(getApiKeyCreation(request, client)).resolves.toBeUndefined();
  });
});
