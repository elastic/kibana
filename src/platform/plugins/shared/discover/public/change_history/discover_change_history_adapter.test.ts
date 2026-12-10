/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HttpSetup } from '@kbn/core-http-browser';
import { createDiscoverChangeHistoryAdapter } from './discover_change_history_adapter';

const setup = ({ canRestore }: { canRestore: boolean }) => {
  const http = { get: jest.fn(), post: jest.fn() };
  const onRestored = jest.fn().mockResolvedValue(undefined);
  const adapter = createDiscoverChangeHistoryAdapter({
    http: http as unknown as HttpSetup,
    canRestore,
    onRestored,
  });
  return { http, onRestored, adapter };
};

describe('createDiscoverChangeHistoryAdapter', () => {
  it('lists changes translating the 0-based page index to the 1-based API page', async () => {
    const { http, adapter } = setup({ canRestore: true });
    http.get.mockResolvedValue({ items: [], total: 0 });

    await adapter.listChanges({ objectId: 'session-1', page: { index: 1, size: 20 } });

    expect(http.get).toHaveBeenCalledWith('/internal/discover_sessions/session-1/history', {
      query: { page: 2, per_page: 20 },
      version: '1',
      signal: undefined,
    });
  });

  it('gets a single change', async () => {
    const { http, adapter } = setup({ canRestore: true });
    http.get.mockResolvedValue({ id: 'change-1' });

    await adapter.getChange({ objectId: 'session-1', changeId: 'change-1' });

    expect(http.get).toHaveBeenCalledWith(
      '/internal/discover_sessions/session-1/history/change-1',
      {
        version: '1',
        signal: undefined,
      }
    );
  });

  it('restores a change and notifies once it is restored', async () => {
    const { http, adapter, onRestored } = setup({ canRestore: true });
    http.post.mockResolvedValue({});

    await adapter.restoreChange?.({ objectId: 'session-1', changeId: 'change-1' });

    expect(http.post).toHaveBeenCalledWith(
      '/internal/discover_sessions/session-1/history/change-1/_restore',
      { version: '1', signal: undefined }
    );
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the restore fails', async () => {
    const { http, adapter, onRestored } = setup({ canRestore: true });
    http.post.mockRejectedValue(new Error('boom'));

    await expect(
      adapter.restoreChange?.({ objectId: 'session-1', changeId: 'change-1' })
    ).rejects.toBeDefined();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('does not expose restore without permission', () => {
    const { adapter } = setup({ canRestore: false });

    expect(adapter.restoreChange).toBeUndefined();
  });
});
