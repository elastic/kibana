/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExportProviderKeyClientInterface, ExportProviderKeyMetadata } from './types';

const createExportProviderKeyClientMock = (): jest.Mocked<ExportProviderKeyClientInterface> => {
  // Works like the client's registry, so a key marked on a context is seen on that context only
  const keysBeingSaved = new WeakMap<object, Set<string>>();

  return {
    isEncryptionAvailable: jest.fn().mockReturnValue(true),
    createAccountKey: jest.fn().mockResolvedValue('export-provider-key-1'),
    markKeyBeingSaved: jest.fn((context: object, keyId: string) => {
      keysBeingSaved.set(context, (keysBeingSaved.get(context) ?? new Set<string>()).add(keyId));
    }),
    isKeyBeingSaved: jest.fn(
      (context: object, keyId: string) => keysBeingSaved.get(context)?.has(keyId) ?? false
    ),
    clearKeyBeingSaved: jest.fn((context: object, keyId: string) => {
      keysBeingSaved.get(context)?.delete(keyId);
    }),
    getKeyMetadata: jest.fn().mockResolvedValue(new Map<string, ExportProviderKeyMetadata>()),
    findAllKeys: jest.fn(async function* findAllKeys(): AsyncGenerator<
      ExportProviderKeyMetadata[]
    > {
      // no key objects by default
    }),
    deleteKeys: jest.fn(async (keys) => keys.map(({ id }) => id)),
    deleteKeysForPackagePolicies: jest.fn().mockResolvedValue(undefined),
    getAccountKey: jest.fn().mockResolvedValue(undefined),
  };
};

export const exportProviderKeyMocks = Object.freeze({
  createClient: createExportProviderKeyClientMock,
});
