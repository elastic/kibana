/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { EsqlExecutionRepository } from './esql_execution_repository';
import type { EsqlExecutionProgress } from './esql_execution_repository';

const TYPE = 'slo-esql-execution';

const setup = ({ canEncrypt = true }: { canEncrypt?: boolean } = {}) => {
  const soClient = savedObjectsClientMock.create();
  const encryptedSoClient = encryptedSavedObjectsMock.createClient();
  const apiKeys = securityServiceMock.createStart().authc.apiKeys;
  const logger = loggingSystemMock.createLogger();
  const repository = new EsqlExecutionRepository({
    apiKeys,
    soClient,
    encryptedSoClient,
    logger,
    granting: { request: httpServerMock.createKibanaRequest(), canEncrypt },
  });
  return { soClient, encryptedSoClient, apiKeys, logger, repository };
};

describe('EsqlExecutionRepository', () => {
  it('creates the document of the revision with the key and no progress', async () => {
    const { soClient, repository } = setup();

    await repository.create(
      { sloId: 'slo-id', revision: 2, spaceId: 'space' },
      { id: 'key-id', apiKey: 'secret' }
    );

    expect(soClient.create).toHaveBeenCalledWith(
      TYPE,
      { sloId: 'slo-id', revision: 2, spaceId: 'space', apiKeyId: 'key-id', apiKey: 'secret' },
      { id: 'slo-id-2', overwrite: true }
    );
  });

  it('refuses to grant a key when encryption is not available', async () => {
    const { apiKeys, repository } = setup({ canEncrypt: false });

    await expect(repository.grantApiKey('slo-id')).rejects.toThrow(/encryptionKey/);
    expect(apiKeys.grantAsInternalUser).not.toHaveBeenCalled();
  });

  it('returns the found documents keyed by id', async () => {
    const { soClient, repository } = setup();
    soClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: 'a-1',
          type: TYPE,
          references: [],
          attributes: { sloId: 'a', revision: 1, spaceId: 'default', apiKeyId: 'k' },
        },
        {
          id: 'b-1',
          type: TYPE,
          references: [],
          attributes: {},
          error: { statusCode: 404, error: 'Not Found', message: 'not found' },
        },
      ],
    });

    const executions = await repository.bulkGet([
      { sloId: 'a', revision: 1 },
      { sloId: 'b', revision: 1 },
    ]);

    expect(soClient.bulkGet).toHaveBeenCalledWith([
      { type: TYPE, id: 'a-1' },
      { type: TYPE, id: 'b-1' },
    ]);
    expect([...executions.entries()]).toEqual([
      ['a-1', { sloId: 'a', revision: 1, spaceId: 'default', apiKeyId: 'k' }],
    ]);
  });

  describe('updateProgress', () => {
    it('only sends the progress attributes', async () => {
      const { soClient, repository } = setup();
      const progress = {
        checkpoint: '2026-12-11T00:01:00.000Z',
        lastAttemptAt: '2026-12-11T00:02:00.000Z',
        lastSuccessAt: '2026-12-11T00:02:00.000Z',
        lastError: null,
        sloId: 'other',
        revision: 9,
        apiKeyId: 'other-key',
        apiKey: 'other-secret',
        spaceId: 'other-space',
      } as EsqlExecutionProgress;

      await repository.updateProgress('slo-id', 1, progress);

      expect(soClient.update).toHaveBeenCalledWith(
        TYPE,
        'slo-id-1',
        {
          checkpoint: '2026-12-11T00:01:00.000Z',
          lastAttemptAt: '2026-12-11T00:02:00.000Z',
          lastSuccessAt: '2026-12-11T00:02:00.000Z',
          lastError: null,
        },
        { refresh: false }
      );
    });

    it('truncates an error longer than the schema limit', async () => {
      const { soClient, repository } = setup();

      await repository.updateProgress('slo-id', 1, { lastError: 'x'.repeat(10001) });

      expect(soClient.update).toHaveBeenCalledWith(
        TYPE,
        'slo-id-1',
        { lastError: 'x'.repeat(10000) },
        { refresh: false }
      );
    });

    it('ignores a document deleted meanwhile', async () => {
      const { soClient, repository, logger } = setup();
      soClient.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE, 'slo-id-1')
      );

      await expect(
        repository.updateProgress('slo-id', 1, { checkpoint: '2026-12-11T00:01:00.000Z' })
      ).resolves.toBeUndefined();
      expect(logger.debug).toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('rethrows other errors', async () => {
      const { soClient, repository } = setup();
      soClient.update.mockRejectedValue(new Error('boom'));

      await expect(repository.updateProgress('slo-id', 1, {})).rejects.toThrow('boom');
    });
  });

  it('returns the decrypted key of the revision', async () => {
    const { encryptedSoClient, repository } = setup();
    encryptedSoClient.getDecryptedAsInternalUser.mockResolvedValue({
      id: 'slo-id-1',
      type: TYPE,
      references: [],
      attributes: { apiKeyId: 'key-id', apiKey: 'secret' },
    });

    await expect(repository.getDecryptedApiKey('slo-id', 1)).resolves.toEqual({
      id: 'key-id',
      apiKey: 'secret',
    });
    expect(encryptedSoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(TYPE, 'slo-id-1');
  });

  it('invalidates the key of the revision and deletes its document', async () => {
    const { soClient, apiKeys, repository } = setup();
    soClient.get.mockResolvedValue({
      id: 'slo-id-1',
      type: TYPE,
      references: [],
      attributes: { apiKeyId: 'key-id' },
    });

    await repository.invalidateAndDelete('slo-id', 1);

    expect(apiKeys.invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-id'] });
    expect(soClient.delete).toHaveBeenCalledWith(TYPE, 'slo-id-1');
  });

  it('ignores a missing document on invalidateAndDelete', async () => {
    const { soClient, apiKeys, repository } = setup();
    soClient.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE, 'slo-id-1')
    );

    await expect(repository.invalidateAndDelete('slo-id', 1)).resolves.toBeUndefined();
    expect(apiKeys.invalidateAsInternalUser).not.toHaveBeenCalled();
    expect(soClient.delete).not.toHaveBeenCalled();
  });
});
