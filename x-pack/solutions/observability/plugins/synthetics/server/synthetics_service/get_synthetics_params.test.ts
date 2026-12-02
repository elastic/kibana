/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SyntheticsServerSetup } from '../types';
import { getSyntheticsParams } from './get_synthetics_params';
import { mockEncryptedSO } from './utils/mocks';

const getServer = (encryptedSavedObjects: ReturnType<typeof mockEncryptedSO>) =>
  ({ encryptedSavedObjects }) as unknown as SyntheticsServerSetup;

describe('getSyntheticsParams', () => {
  it('returns the params for all spaces', async () => {
    const server = getServer(
      mockEncryptedSO({
        params: [
          {
            attributes: { key: 'username', value: 'elastic' },
            namespaces: ['*'],
          },
        ],
      })
    );

    const params = await getSyntheticsParams(server);

    expect(params).toEqual({
      '*': {
        username: 'elastic',
      },
    });
  });

  it('returns the params for specific space', async () => {
    const server = getServer(
      mockEncryptedSO({
        params: [
          {
            attributes: { key: 'username', value: 'elastic' },
            namespaces: ['*'],
          },
        ],
      })
    );

    const params = await getSyntheticsParams(server, { spaceId: 'default' });

    expect(params).toEqual({
      '*': {
        username: 'elastic',
      },
      default: {
        username: 'elastic',
      },
    });
  });

  it('returns the space limited params', async () => {
    const server = getServer(
      mockEncryptedSO({
        params: [
          {
            attributes: { key: 'username', value: 'elastic' },
            namespaces: ['default'],
          },
        ],
      })
    );

    const params = await getSyntheticsParams(server, { spaceId: 'default' });

    expect(params).toEqual({
      default: {
        username: 'elastic',
      },
    });
  });

  it('returns only matching space and all-spaces params when queried for a single space', async () => {
    const server = getServer(
      mockEncryptedSO({
        params: [
          {
            attributes: { key: 'username', value: 'elastic' },
            namespaces: ['default'],
          },
          {
            attributes: { key: 'username-shared', value: 'elastic' },
            namespaces: ['*'],
          },
          {
            attributes: { key: 'username-test-space', value: 'elastic' },
            namespaces: ['test'],
          },
        ],
      })
    );

    const params = await getSyntheticsParams(server, { spaceId: 'default' });

    expect(params).toEqual({
      '*': {
        'username-shared': 'elastic',
      },
      default: {
        username: 'elastic',
        'username-shared': 'elastic',
      },
    });
  });

  it('returns params across all requested spaceIds and materializes all-spaces params for each', async () => {
    const encryptedSO = mockEncryptedSO({
      params: [
        {
          attributes: { key: 'def-key', value: 'def-val' },
          namespaces: ['default'],
        },
        {
          attributes: { key: 'space1-key', value: 's1-val' },
          namespaces: ['space1'],
        },
        {
          attributes: { key: 'space2-key', value: 's2-val' },
          namespaces: ['space2'],
        },
        {
          attributes: { key: 'global-key', value: 'global-val' },
          namespaces: ['*'],
        },
      ],
    });
    const server = getServer(encryptedSO);

    const params = await getSyntheticsParams(server, {
      spaceIds: ['default', 'space1', 'space3'],
    });

    expect(
      encryptedSO.getClient().createPointInTimeFinderDecryptedAsInternalUser
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        namespaces: ['default', 'space1', 'space3'],
      })
    );
    expect(params).toEqual({
      '*': { 'global-key': 'global-val' },
      default: { 'def-key': 'def-val', 'global-key': 'global-val' },
      space1: { 'space1-key': 's1-val', 'global-key': 'global-val' },
      space3: { 'global-key': 'global-val' },
    });
  });

  it('collapses spaceIds containing ALL_SPACES_ID to a single wildcard namespace query', async () => {
    const encryptedSO = mockEncryptedSO({
      params: [
        { attributes: { key: 's1-key', value: 's1-val' }, namespaces: ['space1'] },
        { attributes: { key: 'global-key', value: 'global-val' }, namespaces: ['*'] },
      ],
    });
    const server = getServer(encryptedSO);

    const params = await getSyntheticsParams(server, { spaceIds: ['space1', '*'] });

    expect(
      encryptedSO.getClient().createPointInTimeFinderDecryptedAsInternalUser
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        namespaces: ['*'],
      })
    );
    expect(params).toEqual({
      '*': { 'global-key': 'global-val' },
      space1: { 's1-key': 's1-val', 'global-key': 'global-val' },
    });
  });

  it('skips params that failed to decrypt instead of crashing', async () => {
    const server = getServer(
      mockEncryptedSO({
        params: [
          { error: { statusCode: 500, message: 'decryption failed' }, namespaces: ['space1'] },
          { attributes: { key: 'good', value: 'val' }, namespaces: ['space1'] },
        ],
      })
    );

    const params = await getSyntheticsParams(server, { spaceId: 'space1' });

    expect(params).toEqual({
      space1: { good: 'val' },
    });
  });
});
