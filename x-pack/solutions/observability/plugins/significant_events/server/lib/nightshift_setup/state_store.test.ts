/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { createInitialNightshiftSetupState } from '../../../common';
import { createNightshiftSetupStateStore } from './state_store';
import { NIGHTSHIFT_SETUP_STATE_SO_ID, NIGHTSHIFT_SETUP_STATE_SO_TYPE } from './saved_object';

const running = { ...createInitialNightshiftSetupState(), status: 'running' as const };
const notFound = () =>
  SavedObjectsErrorHelpers.createGenericNotFoundError(
    NIGHTSHIFT_SETUP_STATE_SO_TYPE,
    NIGHTSHIFT_SETUP_STATE_SO_ID
  );
const conflict = () =>
  SavedObjectsErrorHelpers.createConflictError(
    NIGHTSHIFT_SETUP_STATE_SO_TYPE,
    NIGHTSHIFT_SETUP_STATE_SO_ID
  );

describe('state store claim', () => {
  const setup = () => {
    const client = savedObjectsClientMock.create();
    const store = createNightshiftSetupStateStore({ getSoClient: () => client });
    return { client, store };
  };

  it('creates without overwrite on the first claim', async () => {
    const { client, store } = setup();
    client.get.mockRejectedValue(notFound());

    const result = await store.claim(running);

    expect(result.claimed).toBe(true);
    expect(client.create).toHaveBeenCalledWith(NIGHTSHIFT_SETUP_STATE_SO_TYPE, expect.any(Object), {
      id: NIGHTSHIFT_SETUP_STATE_SO_ID,
    });
  });

  it('updates with the read version on a re-run', async () => {
    const { client, store } = setup();
    client.get.mockResolvedValue({
      attributes: { ...createInitialNightshiftSetupState(), status: 'completed' },
      version: 'v7',
    } as never);

    const result = await store.claim(running);

    expect(result.claimed).toBe(true);
    expect(client.update).toHaveBeenCalledWith(
      NIGHTSHIFT_SETUP_STATE_SO_TYPE,
      NIGHTSHIFT_SETUP_STATE_SO_ID,
      expect.any(Object),
      { version: 'v7' }
    );
  });

  it('treats a conflict as already running and returns the stored state', async () => {
    const { client, store } = setup();
    client.get.mockRejectedValueOnce(notFound()).mockResolvedValueOnce({
      attributes: { ...running, updatedAt: new Date().toISOString() },
    } as never);
    client.create.mockRejectedValue(conflict());

    const result = await store.claim(running);

    expect(result.claimed).toBe(false);
    expect(result.state.status).toBe('running');
  });

  it('does not claim over a fresh running state', async () => {
    const { client, store } = setup();
    client.get.mockResolvedValue({
      attributes: { ...running, updatedAt: new Date().toISOString() },
      version: 'v1',
    } as never);

    expect((await store.claim(running)).claimed).toBe(false);
    expect(client.update).not.toHaveBeenCalled();
  });
});
