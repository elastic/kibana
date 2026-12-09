/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { createOwnershipClient } from './ownership_client';
import type { NightshiftOwnershipAttributes } from '../saved_objects/ownership_saved_object';

/** An ownership client over a saved objects client that keeps one object in memory. */
export const setupOwnership = (
  user: Record<string, unknown> = { username: 'ana', full_name: 'Ana' }
) => {
  let attributes: NightshiftOwnershipAttributes | undefined;
  let version = 0;
  let currentUser = user;
  const so = {
    get: jest.fn(async () => {
      if (!attributes) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'nightshift-ownership',
          'ownership'
        );
      }
      return { attributes: structuredClone(attributes), version: String(version) };
    }),
    create: jest.fn(async (_type: string, next: NightshiftOwnershipAttributes) => {
      attributes = structuredClone(next);
      version += 1;
      return { attributes };
    }),
    update: jest.fn(async (_type: string, _id: string, next: NightshiftOwnershipAttributes) => {
      attributes = structuredClone(next);
      version += 1;
      return { attributes };
    }),
    delete: jest.fn(async () => {
      attributes = undefined;
      return {};
    }),
  };
  const client = createOwnershipClient({
    // Tests seed the stored object directly, so nothing may be remembered between calls.
    stateCacheMs: 0,
    getDeps: () =>
      ({
        savedObjects: { getScopedClient: () => ({ asScopedToNamespace: () => so }) },
        security: { authc: { getCurrentUser: () => currentUser } },
      }) as never,
  });
  return {
    client,
    so,
    /** What is stored right now. */
    stored: () => attributes,
    seed: (initial: NightshiftOwnershipAttributes) => {
      attributes = structuredClone(initial);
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
