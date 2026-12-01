/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsServiceMock } from '@kbn/core/server/mocks';
import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import { listSpaceIds } from './list_space_ids';

describe('listSpaceIds', () => {
  const mockSpaces = (ids: string[]) => {
    const savedObjects = savedObjectsServiceMock.createStartContract();
    const repository = savedObjectsRepositoryMock.create();
    repository.find.mockResolvedValue({
      saved_objects: ids.map((id) => ({
        id,
        type: 'space',
        attributes: {},
        references: [],
        score: 0,
      })),
      total: ids.length,
      page: 1,
      per_page: 10_000,
    });
    savedObjects.createInternalRepository.mockReturnValue(repository);
    return savedObjects;
  };

  it('returns every space id', async () => {
    const savedObjects = mockSpaces(['default', 'marketing']);

    await expect(listSpaceIds(savedObjects)).resolves.toEqual(['default', 'marketing']);
    expect(savedObjects.createInternalRepository).toHaveBeenCalledWith(['space']);
  });

  it('always includes the default space', async () => {
    await expect(listSpaceIds(mockSpaces([]))).resolves.toEqual(['default']);
  });
});
