/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Settings } from '../../types';
import { appContextService } from '../app_context';
import { getSettingsOrUndefined } from '../settings';

import {
  isSpaceAwarenessEnabled,
  isSpaceAwarenessMigrationPending,
  getAllSpaceIds,
} from './helpers';

jest.mock('../app_context');
jest.mock('../settings');

function mockGetSettings(settings?: Partial<Settings>) {
  if (settings) {
    jest.mocked(getSettingsOrUndefined).mockResolvedValue(settings as any);
  } else {
    jest.mocked(getSettingsOrUndefined).mockResolvedValue(undefined);
  }
}

describe('isSpaceAwarenessEnabled', () => {
  beforeEach(() => {
    jest.mocked(getSettingsOrUndefined).mockReset();
  });
  it('should return false if user did not optin', async () => {
    mockGetSettings({
      use_space_awareness_migration_status: undefined,
    });
    const res = await isSpaceAwarenessEnabled();

    expect(res).toBe(false);
  });

  it('should return false if settings do not exists', async () => {
    mockGetSettings();
    const res = await isSpaceAwarenessEnabled();

    expect(res).toBe(false);
  });

  it('should return true if user optin', async () => {
    mockGetSettings({
      use_space_awareness_migration_status: 'success',
    });
    const res = await isSpaceAwarenessEnabled();

    expect(res).toBe(true);
  });
});

describe('isSpaceAwarenessMigrationPending', () => {
  beforeEach(() => {
    jest.mocked(getSettingsOrUndefined).mockReset();
  });
  it('should return false if user did not optin', async () => {
    mockGetSettings({
      use_space_awareness_migration_status: undefined,
    });
    const res = await isSpaceAwarenessMigrationPending();

    expect(res).toBe(false);
  });

  it('should return false if settings do not exists', async () => {
    mockGetSettings();
    const res = await isSpaceAwarenessMigrationPending();

    expect(res).toBe(false);
  });

  it('should return false if migration is complete', async () => {
    mockGetSettings({
      use_space_awareness_migration_status: 'success',
    });
    const res = await isSpaceAwarenessMigrationPending();

    expect(res).toBe(false);
  });

  it('should return true if migration is in progress', async () => {
    mockGetSettings({
      use_space_awareness_migration_status: 'pending',
      use_space_awareness_migration_started_at: new Date().toISOString(),
    });
    const res = await isSpaceAwarenessMigrationPending();

    expect(res).toBe(true);
  });

  it('should return false if an old migration is in progress', async () => {
    mockGetSettings({
      use_space_awareness_migration_status: 'pending',
      use_space_awareness_migration_started_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    const res = await isSpaceAwarenessMigrationPending();

    expect(res).toBe(false);
  });
});

describe('getAllSpaceIds', () => {
  const mockFind = jest.fn();

  beforeEach(() => {
    mockFind.mockReset();
    jest.mocked(getSettingsOrUndefined).mockReset();
    jest.mocked(appContextService.getInternalUserSOClientForSpaces).mockReturnValue({
      find: mockFind,
    } as any);
  });

  it('lists the real space objects (ids)', async () => {
    mockFind.mockResolvedValue({
      saved_objects: [{ id: 'default' }, { id: 'space1' }, { id: 'space2' }],
      total: 3,
    });

    const res = await getAllSpaceIds();

    expect(mockFind).toHaveBeenCalledWith(expect.objectContaining({ type: 'space' }));
    expect(res).toEqual({ spaceIds: new Set(['default', 'space1', 'space2']), truncated: false });
  });

  it('fails closed to a global check when no space can be listed', async () => {
    mockFind.mockResolvedValue({ saved_objects: [], total: 0 });

    const res = await getAllSpaceIds();

    expect(res.spaceIds).toEqual(new Set(['*']));
  });

  it('reports truncation when the listing is capped', async () => {
    mockFind.mockResolvedValue({ saved_objects: [{ id: 'default' }], total: 50000 });

    const res = await getAllSpaceIds();

    expect(res.truncated).toBe(true);
  });
});
