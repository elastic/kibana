/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createOwnershipClient } from './ownership_client';
import { createMemoryOwnershipStore } from './ownership_store';
import type { NightshiftOwnershipAttributes } from '../saved_objects/ownership_saved_object';

/** An ownership client over an in-memory store that keeps one document per space. */
export const setupOwnership = (
  user: Record<string, unknown> = { username: 'ana', full_name: 'Ana' }
) => {
  let currentUser = user;
  const store = createMemoryOwnershipStore();
  const client = createOwnershipClient({
    // Tests seed the stored object directly, so nothing may be remembered between calls.
    stateCacheMs: 0,
    getStore: () => store,
    getDeps: () =>
      ({
        security: { authc: { getCurrentUser: () => currentUser } },
      }) as never,
  });
  return {
    client,
    store,
    /** What is stored right now (default space). */
    stored: () => store.peek(),
    seed: (initial: NightshiftOwnershipAttributes) => {
      store.seed(initial);
    },
    /** Switch who is calling, e.g. to an API key. */
    actAs: (next: Record<string, unknown>) => {
      currentUser = next;
    },
  };
};

export const API_KEY_USER = {
  username: 'elastic',
  authentication_type: 'api_key',
  api_key: { id: 'k1', name: 'gitops-sync', managed_by: 'elasticsearch' },
};
