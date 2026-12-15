/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RequestHandlerContext, SavedObject } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { SavedSearchType } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionAttributes } from '@kbn/saved-search-plugin/server';
import { discoverSessionApiData } from './transforms/transform_discover_session.fixtures';
import { transformDiscoverSessionIn } from './transforms';
import { assignStoredInlineDataViewIds } from './transforms/assign_stored_inline_data_view_ids';
import {
  createStoredDiscoverSession,
  deleteStoredDiscoverSession,
  updateStoredDiscoverSession,
} from './stored_session';

jest.mock('uuid', () => ({ v4: jest.fn(() => 'generated-inline-id') }));

const mockClient = { getHistory: jest.fn(), log: jest.fn() };
jest.mock('../change_history/change_history_service', () => ({
  getChangeHistoryClient: jest.fn(async () => mockClient),
  getChangeHistoryLogger: jest.fn(),
}));

const { attributes: apiAttributes, references } =
  transformDiscoverSessionIn(discoverSessionApiData);
const attributes = assignStoredInlineDataViewIds(apiAttributes);
const stored = { attributes, references };

const createSavedObject = (
  overrides: Partial<SavedObject<DiscoverSessionAttributes>> = {}
): SavedObject<DiscoverSessionAttributes> => ({
  id: 'session-id',
  type: SavedSearchType,
  attributes,
  references,
  version: 'WzEsMV0=',
  updated_at: '2026-07-15T12:00:00.000Z',
  ...overrides,
});

describe('stored session change history', () => {
  let coreContext: ReturnType<typeof coreMock.createRequestHandlerContext>;
  let requestContext: RequestHandlerContext;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.getHistory.mockResolvedValue({ total: 0, items: [] });
    mockClient.log.mockResolvedValue(undefined);
    coreContext = coreMock.createRequestHandlerContext();
    coreContext.savedObjects.client.getCurrentNamespace.mockReturnValue('my-space');
    coreContext.security.authc.getCurrentUser.mockReturnValue({
      username: 'elastic',
      profile_uid: 'profile-1',
    } as never);
    requestContext = jest.mocked<RequestHandlerContext>({
      core: Promise.resolve(coreContext),
      resolve: jest.fn().mockResolvedValue({ core: coreContext }),
    });
  });

  describe('create', () => {
    it('starts a new session at sequence 1 and logs a create event', async () => {
      coreContext.savedObjects.client.create.mockResolvedValue(createSavedObject());

      await createStoredDiscoverSession(requestContext, stored);

      expect(coreContext.savedObjects.client.create).toHaveBeenCalledWith(
        SavedSearchType,
        { ...attributes, historySequence: 1 },
        { id: undefined, references }
      );
      expect(mockClient.getHistory).not.toHaveBeenCalled();
      expect(mockClient.log).toHaveBeenCalledWith(
        expect.objectContaining({
          objectType: 'discover_session',
          objectId: 'session-id',
          sequence: 1,
          timestamp: '2026-07-15T12:00:00.000Z',
        }),
        expect.objectContaining({
          action: 'discover_session_create',
          username: 'elastic',
          spaceId: 'my-space',
        })
      );
    });

    it('continues from the history when an ID is recreated after a delete', async () => {
      mockClient.getHistory.mockResolvedValue({
        total: 1,
        items: [{ object: { sequence: 7 } }],
      });
      coreContext.savedObjects.client.create.mockResolvedValue(createSavedObject());

      await createStoredDiscoverSession(requestContext, stored, 'session-id');

      expect(mockClient.getHistory).toHaveBeenCalledWith(
        'my-space',
        'discover_session',
        'session-id',
        {
          size: 1,
        }
      );
      expect(coreContext.savedObjects.client.create).toHaveBeenCalledWith(
        SavedSearchType,
        { ...attributes, historySequence: 8 },
        { id: 'session-id', references }
      );
      expect(mockClient.log).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 8 }),
        expect.anything()
      );
    });

    it('persists no sequence and logs nothing when the history cannot be read', async () => {
      mockClient.getHistory.mockRejectedValue(new Error('es down'));
      const created = createSavedObject();
      coreContext.savedObjects.client.create.mockResolvedValue(created);

      await expect(createStoredDiscoverSession(requestContext, stored, 'session-id')).resolves.toBe(
        created
      );

      // A guessed sequence would repeat numbers that already exist for a recreated ID
      expect(coreContext.savedObjects.client.create).toHaveBeenCalledWith(
        SavedSearchType,
        attributes,
        expect.anything()
      );
      expect(mockClient.log).not.toHaveBeenCalled();
    });

    it('still saves when the history cannot be written', async () => {
      mockClient.log.mockRejectedValue(new Error('es down'));
      const created = createSavedObject();
      coreContext.savedObjects.client.create.mockResolvedValue(created);

      await expect(createStoredDiscoverSession(requestContext, stored)).resolves.toBe(created);
    });
  });

  describe('update', () => {
    const changed = {
      attributes: { ...attributes, title: 'A new title' },
      references,
    };

    it('increments the stored sequence in the same versioned write and logs it', async () => {
      const existing = createSavedObject({ attributes: { ...attributes, historySequence: 4 } });
      const saved = createSavedObject({
        attributes: { ...changed.attributes, historySequence: 5 },
        version: 'WzIsMV0=',
        updated_at: '2026-07-15T13:00:00.000Z',
      });
      coreContext.savedObjects.client.update.mockResolvedValue(saved);
      coreContext.savedObjects.client.get.mockResolvedValue(saved);

      await updateStoredDiscoverSession(requestContext, 'session-id', changed, existing);

      expect(coreContext.savedObjects.client.update).toHaveBeenCalledWith(
        SavedSearchType,
        'session-id',
        { ...changed.attributes, historySequence: 5 },
        { references, mergeAttributes: false, version: 'WzEsMV0=' }
      );
      expect(mockClient.getHistory).not.toHaveBeenCalled();
      expect(mockClient.log).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 5, timestamp: '2026-07-15T13:00:00.000Z' }),
        expect.objectContaining({
          action: 'discover_session_update',
          data: { metadata: { changeCount: expect.any(Number) } },
        })
      );
    });

    it('does not log when a concurrent write makes the versioned update conflict', async () => {
      const existing = createSavedObject({ attributes: { ...attributes, historySequence: 4 } });
      coreContext.savedObjects.client.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(SavedSearchType, 'session-id')
      );

      await expect(
        updateStoredDiscoverSession(requestContext, 'session-id', changed, existing)
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(mockClient.log).not.toHaveBeenCalled();
    });

    it('carries the stored sequence forward and logs nothing when the content is unchanged', async () => {
      const existing = createSavedObject({ attributes: { ...attributes, historySequence: 4 } });
      coreContext.savedObjects.client.update.mockResolvedValue(existing);
      coreContext.savedObjects.client.get.mockResolvedValue(existing);

      await updateStoredDiscoverSession(requestContext, 'session-id', stored, existing);

      expect(coreContext.savedObjects.client.update).toHaveBeenCalledWith(
        SavedSearchType,
        'session-id',
        { ...attributes, historySequence: 4 },
        expect.objectContaining({ version: 'WzEsMV0=' })
      );
      expect(mockClient.log).not.toHaveBeenCalled();
    });

    it('falls back to the latest history event for sessions saved before the sequence was stored', async () => {
      mockClient.getHistory.mockResolvedValue({ total: 1, items: [{ object: { sequence: 3 } }] });
      const saved = createSavedObject({ attributes: changed.attributes });
      coreContext.savedObjects.client.update.mockResolvedValue(saved);
      coreContext.savedObjects.client.get.mockResolvedValue(saved);

      await updateStoredDiscoverSession(requestContext, 'session-id', changed, createSavedObject());

      expect(coreContext.savedObjects.client.update).toHaveBeenCalledWith(
        SavedSearchType,
        'session-id',
        { ...changed.attributes, historySequence: 4 },
        expect.anything()
      );
    });

    it('persists no sequence and logs nothing when a legacy session history cannot be read', async () => {
      mockClient.getHistory.mockRejectedValue(new Error('es down'));
      const saved = createSavedObject({ attributes: changed.attributes });
      coreContext.savedObjects.client.update.mockResolvedValue(saved);
      coreContext.savedObjects.client.get.mockResolvedValue(saved);

      await updateStoredDiscoverSession(requestContext, 'session-id', changed, createSavedObject());

      expect(coreContext.savedObjects.client.update).toHaveBeenCalledWith(
        SavedSearchType,
        'session-id',
        changed.attributes,
        expect.anything()
      );
      expect(mockClient.log).not.toHaveBeenCalled();
    });

    it('logs what the write stored even if the follow-up read fails', async () => {
      const existing = createSavedObject({ attributes: { ...attributes, historySequence: 4 } });
      coreContext.savedObjects.client.update.mockResolvedValue(
        createSavedObject({ updated_at: '2026-07-15T13:00:00.000Z' })
      );
      coreContext.savedObjects.client.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(SavedSearchType, 'session-id')
      );

      await expect(
        updateStoredDiscoverSession(requestContext, 'session-id', changed, existing)
      ).rejects.toThrow();

      expect(mockClient.log).toHaveBeenCalledWith(
        expect.objectContaining({
          sequence: 5,
          snapshot: expect.objectContaining({ title: 'A new title' }),
          timestamp: '2026-07-15T13:00:00.000Z',
        }),
        expect.anything()
      );
    });
  });

  describe('delete', () => {
    it('logs a delete event with the next sequence', async () => {
      coreContext.savedObjects.client.get.mockResolvedValue(
        createSavedObject({ attributes: { ...attributes, historySequence: 6 } })
      );

      await deleteStoredDiscoverSession(requestContext, 'session-id');

      expect(coreContext.savedObjects.client.delete).toHaveBeenCalledWith(
        SavedSearchType,
        'session-id'
      );
      expect(mockClient.log).toHaveBeenCalledWith(
        expect.objectContaining({ objectId: 'session-id', sequence: 7 }),
        expect.objectContaining({ action: 'discover_session_delete', refresh: 'wait_for' })
      );
    });
  });
});
