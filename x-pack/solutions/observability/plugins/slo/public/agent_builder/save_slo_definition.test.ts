/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notificationServiceMock, overlayServiceMock } from '@kbn/core/public/mocks';
import type { SLORepositoryClient } from '../types';
import { buildSloDefinitionAttachment, sloDefinition } from './mocks';
import { createSloDefinitionSaver } from './save_slo_definition';

const CREATE_ROUTE = 'POST /api/observability/slos 2023-10-31';
const GET_ROUTE = 'GET /api/observability/slos/{id} 2023-10-31';
const UPDATE_ROUTE = 'PUT /api/observability/slos/{id} 2023-10-31';

describe('createSloDefinitionSaver', () => {
  const fetch = jest.fn();
  const sloClient: SLORepositoryClient = { fetch, stream: jest.fn() };
  const { toasts } = notificationServiceMock.createStartContract();
  const overlays = overlayServiceMock.createStartContract();
  const updateOrigin = jest.fn();

  const createSaver = () => createSloDefinitionSaver({ sloClient, toasts, overlays });

  beforeEach(() => {
    jest.clearAllMocks();
    updateOrigin.mockResolvedValue(undefined);
  });

  describe('getTargetSloId', () => {
    it('returns nothing for a proposal that was never saved', () => {
      expect(createSaver().getTargetSloId(buildSloDefinitionAttachment())).toBeUndefined();
    });

    it('returns the SLO the proposal updates', () => {
      const attachment = buildSloDefinitionAttachment({
        data: { sloId: 'existing-slo', definition: sloDefinition },
      });

      expect(createSaver().getTargetSloId(attachment)).toBe('existing-slo');
    });

    it('returns the SLO the attachment was saved to', () => {
      const attachment = buildSloDefinitionAttachment({ origin: 'saved-slo' });

      expect(createSaver().getTargetSloId(attachment)).toBe('saved-slo');
    });
  });

  describe('save', () => {
    it('creates the SLO and links the attachment to it', async () => {
      fetch.mockResolvedValueOnce({ id: 'new-slo' });

      await createSaver().save({ attachment: buildSloDefinitionAttachment(), updateOrigin });

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(CREATE_ROUTE, { params: { body: sloDefinition } });
      expect(updateOrigin).toHaveBeenCalledWith('new-slo');
      expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
    });

    it('reports the SLO as created when linking the attachment to it fails', async () => {
      const saver = createSaver();
      const attachment = buildSloDefinitionAttachment();
      fetch.mockResolvedValueOnce({ id: 'new-slo' });
      updateOrigin.mockRejectedValueOnce(new Error('Conversation not found'));

      await saver.save({ attachment, updateOrigin });

      expect(saver.getTargetSloId(attachment)).toBe('new-slo');
      expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
      expect(toasts.addWarning).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Conversation not found' })
      );
      expect(toasts.addDanger).not.toHaveBeenCalled();
    });

    it('updates the created SLO on a second save instead of creating a duplicate', async () => {
      const saver = createSaver();
      const attachment = buildSloDefinitionAttachment();
      fetch
        .mockResolvedValueOnce({ id: 'new-slo' })
        .mockResolvedValueOnce({ updatedAt: '2026-12-23T09:00:00.000Z' })
        .mockResolvedValueOnce({});

      await saver.save({ attachment, updateOrigin });
      await saver.save({ attachment, updateOrigin });

      expect(saver.getTargetSloId(attachment)).toBe('new-slo');
      expect(fetch.mock.calls.map(([route]) => route)).toEqual([
        CREATE_ROUTE,
        GET_ROUTE,
        UPDATE_ROUTE,
      ]);
    });

    it('creates a new SLO for an attachment of another conversation that reuses the id', async () => {
      const saver = createSaver();
      const attachment = buildSloDefinitionAttachment();
      const otherAttachment = buildSloDefinitionAttachment({
        versionData: { version: 1, versionCount: 1, createdAt: '2026-12-23T12:00:00.000Z' },
      });
      fetch.mockResolvedValueOnce({ id: 'new-slo' }).mockResolvedValueOnce({ id: 'other-slo' });

      await saver.save({ attachment, updateOrigin });

      expect(saver.getTargetSloId(otherAttachment)).toBeUndefined();
      expect(saver.isSaved(otherAttachment)).toBe(false);

      await saver.save({ attachment: otherAttachment, updateOrigin });

      expect(fetch.mock.calls.map(([route]) => route)).toEqual([CREATE_ROUTE, CREATE_ROUTE]);
      expect(saver.getTargetSloId(attachment)).toBe('new-slo');
      expect(saver.getTargetSloId(otherAttachment)).toBe('other-slo');
    });

    it('ignores a save while another one is in flight', async () => {
      const saver = createSaver();
      const attachment = buildSloDefinitionAttachment();
      fetch.mockResolvedValueOnce({ id: 'new-slo' });

      await Promise.all([
        saver.save({ attachment, updateOrigin }),
        saver.save({ attachment, updateOrigin }),
      ]);

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(toasts.addWarning).not.toHaveBeenCalled();
    });

    it('refuses to save another version while one is being saved, and says so', async () => {
      const saver = createSaver();
      const otherVersion = buildSloDefinitionAttachment({
        versionData: { version: 2, versionCount: 2, createdAt: '2026-12-23T12:00:00.000Z' },
      });
      fetch.mockResolvedValueOnce({ id: 'new-slo' });

      await Promise.all([
        saver.save({ attachment: buildSloDefinitionAttachment(), updateOrigin }),
        saver.save({ attachment: otherVersion, updateOrigin }),
      ]);

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(toasts.addWarning).toHaveBeenCalledWith(
        'Another save is in progress. Try again when it is done.'
      );
    });

    it('treats a revision of a saved attachment as not saved until it is saved too', async () => {
      const saver = createSaver();
      const revision = buildSloDefinitionAttachment({
        origin: 'saved-slo',
        versionData: {
          version: 2,
          versionCount: 2,
          createdAt: '2026-12-23T12:00:00.000Z',
          originSyncedAt: '2026-12-23T11:00:00.000Z',
        },
      });
      const listener = jest.fn();
      const unsubscribe = saver.subscribe(listener);
      fetch
        .mockResolvedValueOnce({ updatedAt: '2026-12-23T11:00:00.000Z' })
        .mockResolvedValueOnce({});

      expect(saver.isSaved(revision)).toBe(false);

      await saver.save({ attachment: revision, updateOrigin });
      unsubscribe();

      expect(saver.isSaved(revision)).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('treats a version older than the last save as saved', () => {
      const attachment = buildSloDefinitionAttachment({
        origin: 'saved-slo',
        versionData: {
          version: 1,
          versionCount: 1,
          createdAt: '2026-12-23T10:00:00.000Z',
          originSyncedAt: '2026-12-23T11:00:00.000Z',
        },
      });

      expect(createSaver().isSaved(attachment)).toBe(true);
    });

    it('updates the SLO with the definition, without its id and revision', async () => {
      const attachment = buildSloDefinitionAttachment({
        data: {
          sloId: 'existing-slo',
          definition: { ...sloDefinition, id: 'existing-slo', revision: 3 },
        },
      });
      fetch
        .mockResolvedValueOnce({ updatedAt: '2026-12-23T09:00:00.000Z' })
        .mockResolvedValueOnce({});

      const saver = createSaver();
      expect(saver.isSaved(attachment)).toBe(false);

      await saver.save({ attachment, updateOrigin });

      expect(saver.isSaved(attachment)).toBe(true);
      expect(fetch).toHaveBeenNthCalledWith(1, GET_ROUTE, {
        params: { path: { id: 'existing-slo' }, query: {} },
      });
      expect(fetch).toHaveBeenNthCalledWith(2, UPDATE_ROUTE, {
        params: { path: { id: 'existing-slo' }, body: sloDefinition },
      });
      expect(overlays.openConfirm).not.toHaveBeenCalled();
      expect(updateOrigin).toHaveBeenCalledWith('existing-slo');
      expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
    });

    it('asks before overwriting an SLO that changed after the proposal was written', async () => {
      const attachment = buildSloDefinitionAttachment({
        data: { sloId: 'existing-slo', definition: sloDefinition },
      });
      fetch
        .mockResolvedValueOnce({ updatedAt: '2026-12-23T11:00:00.000Z' })
        .mockResolvedValueOnce({});
      overlays.openConfirm.mockResolvedValueOnce(true);

      await createSaver().save({ attachment, updateOrigin });

      expect(overlays.openConfirm).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(UPDATE_ROUTE, expect.anything());
    });

    it('does not update the SLO when the user declines to overwrite it', async () => {
      const attachment = buildSloDefinitionAttachment({
        data: { sloId: 'existing-slo', definition: sloDefinition },
      });
      fetch.mockResolvedValueOnce({ updatedAt: '2026-12-23T11:00:00.000Z' });
      overlays.openConfirm.mockResolvedValueOnce(false);

      await createSaver().save({ attachment, updateOrigin });

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(updateOrigin).not.toHaveBeenCalled();
      expect(toasts.addSuccess).not.toHaveBeenCalled();
    });

    it('reports the server message when the save is rejected', async () => {
      fetch.mockRejectedValueOnce(new Error('Invalid objective.target'));

      await createSaver().save({ attachment: buildSloDefinitionAttachment(), updateOrigin });

      expect(toasts.addDanger).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Invalid objective.target' })
      );
      expect(updateOrigin).not.toHaveBeenCalled();
      expect(toasts.addSuccess).not.toHaveBeenCalled();
    });
  });
});
