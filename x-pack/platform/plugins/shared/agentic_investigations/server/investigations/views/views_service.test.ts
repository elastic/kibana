/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { SavedObject } from '@kbn/core/server';
import {
  INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
  MAX_VIEWS_PER_USER,
  type InvestigationQueueViewAttributes,
} from './saved_object';
import { InvestigationViewsService } from './views_service';

const SPACE = 'default';

const savedView = (
  id: string,
  attributes: Partial<InvestigationQueueViewAttributes> = {}
): SavedObject<InvestigationQueueViewAttributes> => ({
  id,
  type: INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
  references: [],
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  attributes: {
    name: 'Needs review',
    owner: 'u-1',
    state: JSON.stringify({ has_pending_proposal: true, sort_field: 'severity' }),
    ...attributes,
  },
});

describe('InvestigationViewsService', () => {
  const setup = () => {
    const repository = savedObjectsRepositoryMock.create();
    return { repository, service: new InvestigationViewsService({ repository }) };
  };

  it('lists only the owner’s views in the space and parses their state', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValue({
      saved_objects: [savedView('v-1')],
      total: 1,
      per_page: 100,
      page: 1,
    } as never);

    const views = await service.list('u-1', SPACE);

    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        namespaces: [SPACE],
        filter: expect.stringContaining('attributes.owner: "u-1"'),
      })
    );
    expect(views).toEqual([
      {
        id: 'v-1',
        name: 'Needs review',
        state: { has_pending_proposal: true, sort_field: 'severity' },
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
      },
    ]);
  });

  it('escapes quotes in the owner so a uid cannot widen the filter', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValue({ saved_objects: [], total: 0, per_page: 100, page: 1 });

    await service.list('x" or investigation-queue-view.attributes.owner: "y', SPACE);

    expect(repository.find.mock.calls[0][0].filter).toContain('\\"');
  });

  it('reads a view with unreadable state as an empty state', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValue({
      saved_objects: [savedView('v-1', { state: '{not json' })],
      total: 1,
      per_page: 100,
      page: 1,
    } as never);

    const [view] = await service.list('u-1', SPACE);

    expect(view.state).toEqual({});
  });

  it('creates a view owned by the caller', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValue({ saved_objects: [], total: 0, per_page: 0, page: 1 });
    repository.create.mockResolvedValue(savedView('v-2', { name: 'High' }));

    await service.create('u-1', SPACE, { name: 'High', state: { severity: ['high'] } });

    expect(repository.create).toHaveBeenCalledWith(
      INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
      { name: 'High', owner: 'u-1', state: JSON.stringify({ severity: ['high'] }) },
      { namespace: SPACE }
    );
  });

  it('refuses a view past the per-user limit', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValue({
      saved_objects: [],
      total: MAX_VIEWS_PER_USER,
      per_page: 0,
      page: 1,
    });

    await expect(service.create('u-1', SPACE, { name: 'One more', state: {} })).rejects.toThrow(
      /at most/
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('treats another user’s view as missing on update and delete', async () => {
    const { repository, service } = setup();
    repository.get.mockResolvedValue(savedView('v-1', { owner: 'u-2' }));

    await expect(service.update('u-1', SPACE, 'v-1', { name: 'Mine now' })).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    await expect(service.delete('u-1', SPACE, 'v-1')).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('updates the name and state of the owner’s view', async () => {
    const { repository, service } = setup();
    repository.get.mockResolvedValue(savedView('v-1'));

    await service.update('u-1', SPACE, 'v-1', { name: 'Renamed' });

    expect(repository.update).toHaveBeenCalledWith(
      INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
      'v-1',
      { name: 'Renamed' },
      { namespace: SPACE }
    );
  });
});
