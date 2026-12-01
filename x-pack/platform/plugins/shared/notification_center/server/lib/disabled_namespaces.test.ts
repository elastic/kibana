/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUserStorageClient } from '@kbn/core-user-storage-common';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { DISABLED_NAMESPACES_KEY } from '../storage/user_storage';
import { buildDisabledNamespaceFilters, getDisabledNamespaces } from './disabled_namespaces';

const logger = loggingSystemMock.createLogger();

const clientWith = (stored: unknown): IUserStorageClient =>
  ({
    get: jest.fn(async (key: string) => {
      if (key !== DISABLED_NAMESPACES_KEY) {
        throw new Error(`Unexpected key ${key}`);
      }
      return stored;
    }),
  } as unknown as IUserStorageClient);

describe('getDisabledNamespaces', () => {
  it('returns the stored namespaces', async () => {
    await expect(getDisabledNamespaces(clientWith(['agents', 'alerts']), logger)).resolves.toEqual([
      'agents',
      'alerts',
    ]);
  });

  it('drops unknown namespaces', async () => {
    await expect(
      getDisabledNamespaces(clientWith(['workflows', 'retired']), logger)
    ).resolves.toEqual(['workflows']);
  });

  it('returns an empty list when the stored value is invalid', async () => {
    await expect(getDisabledNamespaces(clientWith('workflows'), logger)).resolves.toEqual([]);
  });

  it('returns an empty list when user storage fails', async () => {
    const client = {
      get: jest.fn().mockRejectedValue(new Error('user storage unavailable')),
    } as unknown as IUserStorageClient;

    await expect(getDisabledNamespaces(client, logger)).resolves.toEqual([]);
  });
});

describe('buildDisabledNamespaceFilters', () => {
  it('adds no clause when nothing is disabled', () => {
    expect(buildDisabledNamespaceFilters([])).toEqual([]);
  });

  it('excludes the disabled namespaces', () => {
    expect(buildDisabledNamespaceFilters(['agents', 'workflows'])).toEqual([
      { bool: { must_not: { terms: { namespace: ['agents', 'workflows'] } } } },
    ]);
  });
});
