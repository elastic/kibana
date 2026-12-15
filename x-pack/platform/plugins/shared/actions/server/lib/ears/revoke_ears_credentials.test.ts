/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('./request_ears_revoke', () => ({
  ...jest.requireActual('./request_ears_revoke'),
  requestEarsRevoke: jest.fn(),
  requestEarsRevokeBatch: jest.fn(),
}));

import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { EarsRequestError } from './ears_request_error';
import {
  MAX_EARS_REVOKE_BATCH_SIZE,
  requestEarsRevoke,
  requestEarsRevokeBatch,
} from './request_ears_revoke';
import type { EarsRevokeBatchStatus } from './request_ears_revoke';
import { revokeEarsCredentialsBatch } from './revoke_ears_credentials';

const mockRequestEarsRevoke = requestEarsRevoke as jest.MockedFunction<typeof requestEarsRevoke>;
const mockRequestEarsRevokeBatch = requestEarsRevokeBatch as jest.MockedFunction<
  typeof requestEarsRevokeBatch
>;

const allRevoked = (count: number): EarsRevokeBatchStatus[] =>
  Array.from({ length: count }, () => 'revoked');

describe('revokeEarsCredentialsBatch', () => {
  const logger = loggerMock.create();
  const configurationUtilities = actionsConfigMock.create();

  const revoke = (
    credentialsList: Parameters<typeof revokeEarsCredentialsBatch>[0]['credentialsList']
  ) =>
    revokeEarsCredentialsBatch({
      provider: 'google',
      credentialsList,
      configurationUtilities,
      logger,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockRequestEarsRevokeBatch.mockImplementation(async (_provider, _logger, { tokens }) => ({
      statuses: allRevoked(tokens.length),
    }));
    mockRequestEarsRevoke.mockResolvedValue({});
  });

  it('sends the access token (stripped of its token-type prefix) and the refresh token in one batch', async () => {
    await revoke([{ accessToken: 'Bearer access-token-1', refreshToken: 'refresh-token-1' }]);

    expect(mockRequestEarsRevokeBatch).toHaveBeenCalledTimes(1);
    expect(mockRequestEarsRevokeBatch).toHaveBeenCalledWith(
      'google',
      logger,
      { tokens: ['access-token-1', 'refresh-token-1'] },
      configurationUtilities
    );
    expect(mockRequestEarsRevoke).not.toHaveBeenCalled();
  });

  it('skips the refresh token when it is not present', async () => {
    await revoke([{ accessToken: 'Bearer access-token-1' }]);

    expect(mockRequestEarsRevokeBatch).toHaveBeenCalledWith(
      'google',
      logger,
      { tokens: ['access-token-1'] },
      configurationUtilities
    );
  });

  it('does not call EARS when there is nothing to revoke', async () => {
    await expect(revoke([])).resolves.toEqual([]);
    await expect(revoke([{ accessToken: '' }])).resolves.toEqual([
      { earsRequestIds: [], errors: [] },
    ]);

    expect(mockRequestEarsRevokeBatch).not.toHaveBeenCalled();
    expect(mockRequestEarsRevoke).not.toHaveBeenCalled();
  });

  it('batches the tokens of several credentials into one request and returns one result per credentials', async () => {
    mockRequestEarsRevokeBatch.mockResolvedValueOnce({
      earsRequestId: 'req-1',
      statuses: allRevoked(3),
    });

    await expect(
      revoke([{ accessToken: 'Bearer a-1', refreshToken: 'r-1' }, { accessToken: 'Bearer a-2' }])
    ).resolves.toEqual([
      { earsRequestIds: ['req-1'], errors: [] },
      { earsRequestIds: ['req-1'], errors: [] },
    ]);

    expect(mockRequestEarsRevokeBatch).toHaveBeenCalledTimes(1);
    expect(mockRequestEarsRevokeBatch).toHaveBeenCalledWith(
      'google',
      logger,
      { tokens: ['a-1', 'r-1', 'a-2'] },
      configurationUtilities
    );
  });

  describe('chunking', () => {
    const credentialsWithTokens = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ accessToken: `Bearer token-${i}` }));
    const sentBatchSizes = () =>
      mockRequestEarsRevokeBatch.mock.calls.map(([, , { tokens }]) => tokens.length);

    it.each([
      [1, [1]],
      [MAX_EARS_REVOKE_BATCH_SIZE - 1, [99]],
      [MAX_EARS_REVOKE_BATCH_SIZE, [100]],
      [MAX_EARS_REVOKE_BATCH_SIZE + 1, [100, 1]],
      [2 * MAX_EARS_REVOKE_BATCH_SIZE, [100, 100]],
      [2 * MAX_EARS_REVOKE_BATCH_SIZE + 1, [100, 100, 1]],
    ])('sends %i tokens as batches of %j', async (count, expectedSizes) => {
      const results = await revoke(credentialsWithTokens(count));

      expect(sentBatchSizes()).toEqual(expectedSizes);
      expect(results).toHaveLength(count);
      expect(results.every(({ errors }) => errors.length === 0)).toBe(true);
    });

    it('keeps the tokens in order across chunks, even when one credentials spans the boundary', async () => {
      // 99 single-token credentials, then one with an access and refresh token straddling the cap.
      const credentialsList = [
        ...credentialsWithTokens(MAX_EARS_REVOKE_BATCH_SIZE - 1),
        { accessToken: 'Bearer straddler-access', refreshToken: 'straddler-refresh' },
      ];
      mockRequestEarsRevokeBatch
        .mockResolvedValueOnce({
          earsRequestId: 'req-chunk-1',
          statuses: allRevoked(MAX_EARS_REVOKE_BATCH_SIZE),
        })
        .mockResolvedValueOnce({ earsRequestId: 'req-chunk-2', statuses: ['error'] });

      const results = await revoke(credentialsList);

      const [, , secondChunk] = mockRequestEarsRevokeBatch.mock.calls[1];
      expect(secondChunk).toEqual({ tokens: ['straddler-refresh'] });
      expect(results[MAX_EARS_REVOKE_BATCH_SIZE - 1].earsRequestIds).toEqual([
        'req-chunk-1',
        'req-chunk-2',
      ]);
      expect(results[MAX_EARS_REVOKE_BATCH_SIZE - 1].errors).toHaveLength(1);
      expect(results[0]).toEqual({ earsRequestIds: ['req-chunk-1'], errors: [] });
    });

    it('does not make the second request until the first has finished', async () => {
      let releaseFirst: () => void = () => {};
      mockRequestEarsRevokeBatch.mockImplementationOnce(
        (_provider, _logger, { tokens }) =>
          new Promise((resolve) => {
            releaseFirst = () => resolve({ statuses: allRevoked(tokens.length) });
          })
      );

      const pending = revoke(credentialsWithTokens(MAX_EARS_REVOKE_BATCH_SIZE + 1));
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockRequestEarsRevokeBatch).toHaveBeenCalledTimes(1);

      releaseFirst();
      await pending;
      expect(mockRequestEarsRevokeBatch).toHaveBeenCalledTimes(2);
    });
  });

  describe('per-token statuses', () => {
    it('counts revoked and not_found as success', async () => {
      mockRequestEarsRevokeBatch.mockResolvedValueOnce({
        earsRequestId: 'req-1',
        statuses: ['revoked', 'not_found'],
      });

      await expect(revoke([{ accessToken: 'Bearer a-1', refreshToken: 'r-1' }])).resolves.toEqual([
        { earsRequestIds: ['req-1'], errors: [] },
      ]);
    });

    it('reports an error status against the credentials it belongs to, not the others in the batch', async () => {
      mockRequestEarsRevokeBatch.mockResolvedValueOnce({
        earsRequestId: 'req-1',
        statuses: ['revoked', 'error', 'not_found', 'revoked'],
      });

      const results = await revoke([
        { accessToken: 'Bearer a-1', refreshToken: 'r-1' },
        { accessToken: 'Bearer a-2', refreshToken: 'r-2' },
      ]);

      expect(results[0].errors).toHaveLength(1);
      expect(results[0].errors[0]).toEqual(
        new Error('The provider failed to revoke the refresh token (batch index 1)')
      );
      expect(results[0].earsRequestIds).toEqual(['req-1']);
      expect(results[1]).toEqual({ earsRequestIds: ['req-1'], errors: [] });
    });

    it('reports an error for every token the provider could not revoke', async () => {
      mockRequestEarsRevokeBatch.mockResolvedValueOnce({
        statuses: ['error', 'error'],
      });

      const [result] = await revoke([{ accessToken: 'Bearer a-1', refreshToken: 'r-1' }]);

      expect(result.errors).toHaveLength(2);
    });

    it('omits missing request ids', async () => {
      await expect(revoke([{ accessToken: 'Bearer a-1' }])).resolves.toEqual([
        { earsRequestIds: [], errors: [] },
      ]);
    });
  });

  describe('whole-request failures', () => {
    it.each([400, 401, 403])(
      'fails every credentials in the batch, keeping the request id, on a %i response',
      async (status) => {
        const failure = new EarsRequestError({
          message: 'Failed to batch revoke tokens via auth redirect service',
          status,
          earsRequestId: 'req-fail',
        });
        mockRequestEarsRevokeBatch.mockRejectedValueOnce(failure);

        await expect(
          revoke([
            { accessToken: 'Bearer a-1', refreshToken: 'r-1' },
            { accessToken: 'Bearer a-2' },
          ])
        ).resolves.toEqual([
          { earsRequestIds: ['req-fail'], errors: [failure, failure] },
          { earsRequestIds: ['req-fail'], errors: [failure] },
        ]);
        expect(mockRequestEarsRevoke).not.toHaveBeenCalled();
      }
    );

    it('still revokes the later chunks after one chunk fails', async () => {
      const failure = new EarsRequestError({ message: 'x', status: 400, earsRequestId: 'req-400' });
      mockRequestEarsRevokeBatch
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce({ earsRequestId: 'req-ok', statuses: ['revoked'] });

      const results = await revoke(
        Array.from({ length: MAX_EARS_REVOKE_BATCH_SIZE + 1 }, (_, i) => ({
          accessToken: `Bearer token-${i}`,
        }))
      );

      expect(results[0]).toEqual({ earsRequestIds: ['req-400'], errors: [failure] });
      expect(results[MAX_EARS_REVOKE_BATCH_SIZE - 1].errors).toEqual([failure]);
      expect(results[MAX_EARS_REVOKE_BATCH_SIZE]).toEqual({
        earsRequestIds: ['req-ok'],
        errors: [],
      });
    });

    it('does not fall back to single revokes for a 4xx failure', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(
        new EarsRequestError({ message: 'x', status: 400 })
      );

      await revoke([{ accessToken: 'Bearer a-1' }]);

      expect(mockRequestEarsRevoke).not.toHaveBeenCalled();
    });
  });

  describe('retry of a transiently failed batch', () => {
    it.each([
      ['a 500', new EarsRequestError({ message: 'x', status: 500, earsRequestId: 'req-500' })],
      ['a 503', new EarsRequestError({ message: 'x', status: 503, earsRequestId: 'req-503' })],
      ['a network error or timeout', new Error('socket hang up')],
    ])('revokes the batch one token at a time after %s', async (_, failure) => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(failure);
      mockRequestEarsRevoke
        .mockResolvedValueOnce({ earsRequestId: 'req-a' })
        .mockResolvedValueOnce({ earsRequestId: 'req-r' });

      await expect(
        revoke([{ accessToken: 'Bearer access-1', refreshToken: 'refresh-1' }])
      ).resolves.toEqual([{ earsRequestIds: ['req-a', 'req-r'], errors: [] }]);

      expect(mockRequestEarsRevoke).toHaveBeenCalledTimes(2);
    });

    it('reports the failures of the single-token retry against the credentials they belong to', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(
        new EarsRequestError({ message: 'x', status: 502 })
      );
      const failure = new EarsRequestError({ message: 'y', status: 502, earsRequestId: 'req-502' });
      mockRequestEarsRevoke
        .mockResolvedValueOnce({ earsRequestId: 'req-1' })
        .mockRejectedValueOnce(failure);

      await expect(
        revoke([{ accessToken: 'Bearer access-1' }, { accessToken: 'Bearer access-2' }])
      ).resolves.toEqual([
        { earsRequestIds: ['req-1'], errors: [] },
        { earsRequestIds: ['req-502'], errors: [failure] },
      ]);
    });

    it('keeps using the batch endpoint for the later chunks', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(
        new EarsRequestError({ message: 'x', status: 503 })
      );

      await revoke(
        Array.from({ length: MAX_EARS_REVOKE_BATCH_SIZE + 1 }, (_, i) => ({
          accessToken: `Bearer token-${i}`,
        }))
      );

      expect(mockRequestEarsRevokeBatch).toHaveBeenCalledTimes(2);
      expect(mockRequestEarsRevoke).toHaveBeenCalledTimes(MAX_EARS_REVOKE_BATCH_SIZE);
    });
  });

  describe('fallback when EARS has no batch endpoint (404)', () => {
    const notFound = () =>
      new EarsRequestError({ message: 'x', status: 404, earsRequestId: 'req-404' });

    it('revokes each token through the single-token endpoint', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(notFound());
      mockRequestEarsRevoke
        .mockResolvedValueOnce({ earsRequestId: 'req-a' })
        .mockResolvedValueOnce({ earsRequestId: 'req-r' });

      await expect(
        revoke([{ accessToken: 'Bearer access-1', refreshToken: 'refresh-1' }])
      ).resolves.toEqual([{ earsRequestIds: ['req-a', 'req-r'], errors: [] }]);

      expect(mockRequestEarsRevoke).toHaveBeenCalledTimes(2);
      expect(mockRequestEarsRevoke).toHaveBeenCalledWith(
        'google',
        logger,
        { token: 'access-1' },
        configurationUtilities
      );
      expect(mockRequestEarsRevoke).toHaveBeenCalledWith(
        'google',
        logger,
        { token: 'refresh-1' },
        configurationUtilities
      );
    });

    it('reports single-token failures against the credentials they belong to', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(notFound());
      const failure = new EarsRequestError({ message: 'x', status: 502, earsRequestId: 'req-502' });
      mockRequestEarsRevoke
        .mockResolvedValueOnce({ earsRequestId: 'req-1' })
        .mockRejectedValueOnce(failure);

      await expect(
        revoke([{ accessToken: 'Bearer access-1' }, { accessToken: 'Bearer access-2' }])
      ).resolves.toEqual([
        { earsRequestIds: ['req-1'], errors: [] },
        { earsRequestIds: ['req-502'], errors: [failure] },
      ]);
    });

    it('stops trying the batch endpoint after the first 404', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(notFound());

      const results = await revoke(
        Array.from({ length: 2 * MAX_EARS_REVOKE_BATCH_SIZE + 1 }, (_, i) => ({
          accessToken: `Bearer token-${i}`,
        }))
      );

      expect(mockRequestEarsRevokeBatch).toHaveBeenCalledTimes(1);
      expect(mockRequestEarsRevoke).toHaveBeenCalledTimes(2 * MAX_EARS_REVOKE_BATCH_SIZE + 1);
      expect(results).toHaveLength(2 * MAX_EARS_REVOKE_BATCH_SIZE + 1);
    });

    it('keeps the batch result of chunks that were already revoked before the 404', async () => {
      mockRequestEarsRevokeBatch
        .mockResolvedValueOnce({
          earsRequestId: 'req-batch',
          statuses: allRevoked(MAX_EARS_REVOKE_BATCH_SIZE),
        })
        .mockRejectedValueOnce(notFound());
      mockRequestEarsRevoke.mockResolvedValueOnce({ earsRequestId: 'req-single' });

      const results = await revoke(
        Array.from({ length: MAX_EARS_REVOKE_BATCH_SIZE + 1 }, (_, i) => ({
          accessToken: `Bearer token-${i}`,
        }))
      );

      expect(mockRequestEarsRevoke).toHaveBeenCalledTimes(1);
      expect(results[0]).toEqual({ earsRequestIds: ['req-batch'], errors: [] });
      expect(results[MAX_EARS_REVOKE_BATCH_SIZE]).toEqual({
        earsRequestIds: ['req-single'],
        errors: [],
      });
    });

    it('logs the fallback without any token value', async () => {
      mockRequestEarsRevokeBatch.mockRejectedValueOnce(notFound());

      await revoke([{ accessToken: 'Bearer secret-access' }]);

      expect(logger.debug).toHaveBeenCalledTimes(1);
      expect(JSON.stringify((logger.debug as jest.Mock).mock.calls)).not.toContain('secret-access');
    });
  });
});
