/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-internal/mocks';
import { findSavedObjectsByAttributeIds } from './find_saved_objects_by_attribute_ids';

const TYPE = 'my-type';

describe('findSavedObjectsByAttributeIds', () => {
  let soClient: jest.Mocked<SavedObjectsClientContract>;

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
    soClient.find.mockResolvedValue({ saved_objects: [], total: 0, per_page: 1, page: 1 });
  });

  it('returns [] without querying when no ids are given', async () => {
    await expect(findSavedObjectsByAttributeIds(soClient, TYPE, [])).resolves.toEqual([]);

    expect(soClient.find).not.toHaveBeenCalled();
  });

  it('finds a single id', async () => {
    await findSavedObjectsByAttributeIds(soClient, TYPE, ['slo-id-1234']);

    expect(soClient.find).toHaveBeenCalledWith({
      type: TYPE,
      page: 1,
      perPage: 1,
      filter: 'my-type.attributes.id:(slo-id-1234)',
    });
  });

  it('finds several ids in one query', async () => {
    await findSavedObjectsByAttributeIds(soClient, TYPE, ['a', 'b']);

    expect(soClient.find).toHaveBeenCalledWith({
      type: TYPE,
      page: 1,
      perPage: 2,
      filter: 'my-type.attributes.id:(a or b)',
    });
  });

  it('scopes the query to the namespace when given', async () => {
    await findSavedObjectsByAttributeIds(soClient, TYPE, ['a'], 'my-space');

    expect(soClient.find).toHaveBeenCalledWith(
      expect.objectContaining({ namespaces: ['my-space'] })
    );
  });

  it('escapes KQL special characters in ids', async () => {
    await findSavedObjectsByAttributeIds(soClient, TYPE, ['a:b(c)']);

    expect(soClient.find).toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'my-type.attributes.id:(a\\:b\\(c\\))' })
    );
  });

  it('returns the found saved objects', async () => {
    const savedObject = { id: 'so-id', type: TYPE, score: 0, references: [], attributes: {} };
    soClient.find.mockResolvedValueOnce({
      saved_objects: [savedObject],
      total: 1,
      per_page: 1,
      page: 1,
    });

    await expect(findSavedObjectsByAttributeIds(soClient, TYPE, ['a'])).resolves.toEqual([
      savedObject,
    ]);
  });
});
