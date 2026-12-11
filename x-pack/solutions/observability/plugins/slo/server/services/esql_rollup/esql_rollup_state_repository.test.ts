/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { EsqlRollupStateRepository } from './esql_rollup_state_repository';

const TYPE = 'slo-esql-rollup-state';

describe('EsqlRollupStateRepository', () => {
  it('upserts the state with a deterministic id', async () => {
    const soClient = savedObjectsClientMock.create();
    const repository = new EsqlRollupStateRepository(soClient);
    const state = {
      sloId: 'slo-id',
      revision: 2,
      spaceId: 'default',
      checkpoint: '2026-12-11T00:00:00.000Z',
    };

    await repository.upsert(state);

    expect(soClient.create).toHaveBeenCalledWith(TYPE, state, {
      id: 'slo-id-2',
      overwrite: true,
    });
  });

  it('truncates an error longer than the schema limit', async () => {
    const soClient = savedObjectsClientMock.create();
    const repository = new EsqlRollupStateRepository(soClient);

    await repository.upsert({
      sloId: 'slo-id',
      revision: 1,
      spaceId: 'default',
      lastError: 'x'.repeat(10001),
    });

    expect(soClient.create).toHaveBeenCalledWith(
      TYPE,
      expect.objectContaining({ lastError: 'x'.repeat(10000) }),
      { id: 'slo-id-1', overwrite: true }
    );
  });

  it('returns the found states keyed by id', async () => {
    const soClient = savedObjectsClientMock.create();
    soClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: 'a-1',
          type: TYPE,
          references: [],
          attributes: { sloId: 'a', revision: 1, spaceId: 'default' },
        },
        {
          id: 'b-1',
          type: TYPE,
          error: { statusCode: 404, error: 'Not Found', message: 'not found' },
        },
      ],
    });
    const repository = new EsqlRollupStateRepository(soClient);

    const states = await repository.bulkGet([
      { sloId: 'a', revision: 1 },
      { sloId: 'b', revision: 1 },
    ]);

    expect(soClient.bulkGet).toHaveBeenCalledWith([
      { type: TYPE, id: 'a-1' },
      { type: TYPE, id: 'b-1' },
    ]);
    expect([...states.entries()]).toEqual([
      ['a-1', { sloId: 'a', revision: 1, spaceId: 'default' }],
    ]);
  });

  it('ignores a missing document on delete', async () => {
    const soClient = savedObjectsClientMock.create();
    soClient.delete.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE));
    const repository = new EsqlRollupStateRepository(soClient);

    await expect(repository.delete('slo-id', 1)).resolves.toBeUndefined();
    expect(soClient.delete).toHaveBeenCalledWith(TYPE, 'slo-id-1');
  });

  it('rethrows other delete errors', async () => {
    const soClient = savedObjectsClientMock.create();
    soClient.delete.mockRejectedValue(new Error('boom'));
    const repository = new EsqlRollupStateRepository(soClient);

    await expect(repository.delete('slo-id', 1)).rejects.toThrow('boom');
  });
});
