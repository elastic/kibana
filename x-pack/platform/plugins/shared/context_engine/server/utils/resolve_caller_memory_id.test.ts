/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveCallerMemoryId } from './resolve_caller_memory_id';

describe('resolveCallerMemoryId', () => {
  it('keys a service account by its id without looking up a profile', async () => {
    const getCurrentProfileId = jest.fn();

    await expect(
      resolveCallerMemoryId({
        principal: {
          type: 'service_account',
          serviceAccountId: 'kibana/ops-agent',
          variant: 'stack',
        },
        getCurrentProfileId,
      })
    ).resolves.toBe('service_account:kibana/ops-agent');
    expect(getCurrentProfileId).not.toHaveBeenCalled();
  });

  it('keys a user by the profile id', async () => {
    await expect(
      resolveCallerMemoryId({
        principal: { type: 'user', username: 'jdoe' },
        getCurrentProfileId: async () => 'u_jdoe_profile',
      })
    ).resolves.toBe('u_jdoe_profile');
  });

  it('keys an API key by the profile of its owner', async () => {
    await expect(
      resolveCallerMemoryId({
        principal: { type: 'api_key', apiKeyId: 'key-1', variant: 'stack' },
        getCurrentProfileId: async () => 'u_jdoe_profile',
      })
    ).resolves.toBe('u_jdoe_profile');
  });

  it('returns nothing for a caller with neither', async () => {
    await expect(
      resolveCallerMemoryId({ principal: null, getCurrentProfileId: async () => null })
    ).resolves.toBeUndefined();
  });
});
