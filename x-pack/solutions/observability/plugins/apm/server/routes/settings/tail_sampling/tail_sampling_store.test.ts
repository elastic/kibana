/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  SavedObjectTailSamplingStore,
  TailSamplingVersionConflictError,
  type TailSamplingToStore,
} from './tail_sampling_store';

const TYPE = 'tail_sampling_config';
const ID = 'tail_sampling_config';

const config = { policies: [{ name: 'all', type: 'always_sample' }] };

const doc: TailSamplingToStore = {
  enabled: true,
  processor: 'tail_sampling',
  config,
  configHash: 'hash-1',
  policyState: 'pending',
  updatedBy: 'elastic',
};

const attributes = {
  enabled: true,
  processor: 'tail_sampling',
  configJson: JSON.stringify(config),
  configHash: 'hash-1',
  policyState: 'pending',
  updatedBy: 'elastic',
};

const savedObject = (overrides: Record<string, unknown> = {}) => ({
  id: ID,
  type: TYPE,
  references: [],
  attributes,
  version: 'WzEsMV0=',
  updated_at: '2026-12-03T10:00:00.000Z',
  ...overrides,
});

describe('SavedObjectTailSamplingStore', () => {
  let client: ReturnType<typeof savedObjectsClientMock.create>;
  let store: SavedObjectTailSamplingStore;

  beforeEach(() => {
    client = savedObjectsClientMock.create();
    store = new SavedObjectTailSamplingStore(client);
  });

  describe('get', () => {
    it('returns undefined when nothing is saved', async () => {
      client.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE, ID));
      expect(await store.get()).toBeUndefined();
    });

    it('returns the document with the config parsed and the saved object version', async () => {
      client.get.mockResolvedValue(savedObject());
      expect(await store.get()).toEqual({
        enabled: true,
        processor: 'tail_sampling',
        config,
        configHash: 'hash-1',
        policyState: 'pending',
        updatedBy: 'elastic',
        version: 'WzEsMV0=',
        updatedAt: '2026-12-03T10:00:00.000Z',
      });
      expect(client.get).toHaveBeenCalledWith(TYPE, ID);
    });

    it('rethrows other errors', async () => {
      client.get.mockRejectedValue(new Error('boom'));
      await expect(store.get()).rejects.toThrow('boom');
    });
  });

  describe('save', () => {
    it('writes the one document with the config as JSON and returns it', async () => {
      client.create.mockResolvedValue(savedObject({ version: 'WzIsMV0=' }));
      const saved = await store.save(doc);
      expect(client.create).toHaveBeenCalledWith(TYPE, attributes, {
        id: ID,
        overwrite: false,
        version: undefined,
      });
      expect(saved).toEqual({ ...doc, version: 'WzIsMV0=', updatedAt: '2026-12-03T10:00:00.000Z' });
    });

    it('does not overwrite an existing document on a first save, which then conflicts', async () => {
      client.create.mockRejectedValue(SavedObjectsErrorHelpers.createConflictError(TYPE, ID));
      await expect(store.save(doc)).rejects.toBeInstanceOf(TailSamplingVersionConflictError);
      expect(client.create).toHaveBeenCalledWith(
        TYPE,
        attributes,
        expect.objectContaining({ overwrite: false })
      );
    });

    it('passes the version and allows overwriting so a stale write is rejected', async () => {
      client.create.mockResolvedValue(savedObject());
      await store.save(doc, 'WzEsMV0=');
      expect(client.create).toHaveBeenCalledWith(
        TYPE,
        attributes,
        expect.objectContaining({ overwrite: true, version: 'WzEsMV0=' })
      );
    });

    it('throws a conflict error on a version conflict', async () => {
      client.create.mockRejectedValue(SavedObjectsErrorHelpers.createConflictError(TYPE, ID));
      await expect(store.save(doc, 'stale')).rejects.toBeInstanceOf(
        TailSamplingVersionConflictError
      );
    });

    it('rethrows other errors', async () => {
      client.create.mockRejectedValue(new Error('boom'));
      await expect(store.save(doc)).rejects.toThrow('boom');
    });
  });

  describe('updatePolicyState', () => {
    it('updates only policyState, with the version, and returns the document', async () => {
      client.update.mockResolvedValue({ id: ID, type: TYPE, references: [], attributes: {} });
      client.get.mockResolvedValue(
        savedObject({ attributes: { ...attributes, policyState: 'synced' }, version: 'WzMsMV0=' })
      );
      const updated = await store.updatePolicyState('synced', 'WzEsMV0=');
      expect(client.update).toHaveBeenCalledWith(
        TYPE,
        ID,
        { policyState: 'synced' },
        { version: 'WzEsMV0=' }
      );
      expect(updated).toMatchObject({ policyState: 'synced', version: 'WzMsMV0=' });
    });

    it('throws a conflict error when the document changed since', async () => {
      client.update.mockRejectedValue(SavedObjectsErrorHelpers.createConflictError(TYPE, ID));
      await expect(store.updatePolicyState('synced', 'stale')).rejects.toBeInstanceOf(
        TailSamplingVersionConflictError
      );
      expect(client.get).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('removes the document when the version matches', async () => {
      client.get.mockResolvedValue(savedObject());
      await store.delete('WzEsMV0=');
      expect(client.delete).toHaveBeenCalledWith(TYPE, ID);
    });

    it('throws a conflict error and removes nothing when the document changed since', async () => {
      client.get.mockResolvedValue(savedObject({ version: 'WzIsMV0=' }));
      await expect(store.delete('WzEsMV0=')).rejects.toBeInstanceOf(
        TailSamplingVersionConflictError
      );
      expect(client.delete).not.toHaveBeenCalled();
    });

    it('does nothing when nothing is saved', async () => {
      client.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE, ID));
      await store.delete('WzEsMV0=');
      expect(client.delete).not.toHaveBeenCalled();
    });

    it('ignores a document that was removed in the meantime', async () => {
      client.get.mockResolvedValue(savedObject());
      client.delete.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE, ID)
      );
      await expect(store.delete('WzEsMV0=')).resolves.toBeUndefined();
    });
  });
});
