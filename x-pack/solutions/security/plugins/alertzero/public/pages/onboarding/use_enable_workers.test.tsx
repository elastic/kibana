/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { API_VERSIONS, buildWorkerUrl } from '@kbn/alertzero-common';
import { queryKeys } from '../../query_keys';
import { useEnableWorkers } from './use_enable_workers';

const WORKER_ID = 'worker-a';
const OTHER_ID = 'worker-b';

const mockEnsureWorkerServiceAccounts = jest.fn();
jest.mock('../../service_accounts/ensure_worker_service_accounts', () => ({
  ensureWorkerServiceAccounts: (...args: unknown[]) => mockEnsureWorkerServiceAccounts(...args),
}));

jest.mock('../../telemetry', () => ({
  useReportToastError: () => jest.fn(),
  classifyError: jest.fn(),
}));
jest.mock('@kbn/kibana-react-plugin/public', () => ({ useKibana: jest.fn() }));

type PatchCall = [url: string, options: { version: string; body: string }];

const patchBody = ([, { body }]: PatchCall) => JSON.parse(body);

const cachedList = {
  workers: [
    { id: WORKER_ID, settings: { serviceAccountId: 'kibana/bound' }, settingsRevision: 3 },
    { id: OTHER_ID, settings: {}, settingsRevision: 1 },
  ],
};

const setup = (
  accountResult: Record<string, unknown>,
  {
    fresh,
    cached = cachedList,
    getError,
    enabled = { [WORKER_ID]: true, [OTHER_ID]: false },
  }: {
    fresh?: { workers: Array<Record<string, unknown>> };
    cached?: { workers: Array<Record<string, unknown>> };
    getError?: Error;
    enabled?: Record<string, boolean>;
  } = {}
) => {
  const patch = jest.fn(async (..._args: PatchCall) => ({ worker: { settingsRevision: 8 } }));
  const get = jest.fn(async () => {
    if (getError) throw getError;
    return fresh ?? cached;
  });
  const onSuccess = jest.fn();
  const onSavingChange = jest.fn();
  const addError = jest.fn();
  (useKibana as jest.Mock).mockReturnValue({
    services: {
      http: { patch, get },
      serviceAccounts: {},
      isServerless: false,
      notifications: {
        toasts: { addDanger: jest.fn(), addWarning: jest.fn(), addError },
      },
    },
  });
  mockEnsureWorkerServiceAccounts.mockImplementation(
    async (_http: unknown, _accounts: unknown, ids: string[]) =>
      new Map(ids.map((id) => [id, accountResult]))
  );

  const queryClient = new QueryClient();
  queryClient.setQueryData(queryKeys.workers.list(), cached);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => useEnableWorkers([WORKER_ID, OTHER_ID], enabled, onSuccess, onSavingChange),
    { wrapper }
  );
  return {
    patch,
    get,
    addError,
    result,
    onSuccess,
    onSavingChange,
    queryClient,
    enable: () => act(async () => result.current.handleEnableAndContinue()),
  };
};

describe('useEnableWorkers', () => {
  it('only toggles a worker whose existing binding is kept', async () => {
    const { patch, enable } = setup({ ok: true, serviceAccountId: 'kibana/bound' });

    await enable();

    expect(patch).toHaveBeenCalledWith(buildWorkerUrl(WORKER_ID), {
      version: API_VERSIONS.internal.v1,
      body: JSON.stringify({ enabled: true }),
    });
  });

  it('binds a worker to a different account in one write', async () => {
    const { patch, enable } = setup({ ok: true, serviceAccountId: 'kibana/new' });

    await enable();

    const calls = patch.mock.calls.filter(([url]) => url === buildWorkerUrl(WORKER_ID));
    expect(calls.map(patchBody)).toEqual([
      { enabled: true, settings: { serviceAccountId: 'kibana/new' }, settingsRevision: 3 },
    ]);
  });

  it('clears then rebinds an account that came back under the same id', async () => {
    const { patch, enable } = setup({
      ok: true,
      serviceAccountId: 'kibana/bound',
      replacedBound: true,
    });

    await enable();

    const calls = patch.mock.calls.filter(([url]) => url === buildWorkerUrl(WORKER_ID));
    expect(calls.map(patchBody)).toEqual([
      { enabled: false, settings: { serviceAccountId: null }, settingsRevision: 3 },
      {
        enabled: true,
        settings: { serviceAccountId: 'kibana/bound' },
        // The revision comes from the clearing write's response.
        settingsRevision: 8,
      },
    ]);
  });

  it('refreshes the workers cache when a clear committed but the rebind failed', async () => {
    const { patch, queryClient, enable } = setup({
      ok: true,
      serviceAccountId: 'kibana/bound',
      replacedBound: true,
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    patch.mockImplementation(async (url: string, { body }: PatchCall[1]) => {
      const { settings } = JSON.parse(body);
      if (url === buildWorkerUrl(WORKER_ID) && settings?.serviceAccountId === null) {
        return { worker: { settingsRevision: 8 } };
      }
      throw new Error('patch failed');
    });

    await enable();

    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.workers.list() });
  });

  it('does not clear the binding when the account is unusable', async () => {
    const { patch, enable } = setup({ ok: false, error: 'unusable' });

    await enable();

    expect(patch.mock.calls.map(([url]) => url)).not.toContain(buildWorkerUrl(WORKER_ID));
  });

  it('submits a worker that the refreshed list blocks as off, with no service account', async () => {
    const { patch, get, enable } = setup(
      { ok: true, serviceAccountId: 'kibana/bound' },
      {
        fresh: {
          workers: [
            { ...cachedList.workers[0], blockingReasons: ['context_engine_disabled'] },
            { ...cachedList.workers[1], blockingReasons: [] },
          ],
        },
      }
    );

    await enable();

    expect(get).toHaveBeenCalledTimes(1);
    expect(mockEnsureWorkerServiceAccounts).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      [],
      expect.anything()
    );
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenCalledWith(buildWorkerUrl(WORKER_ID), {
      version: API_VERSIONS.internal.v1,
      body: JSON.stringify({ enabled: false }),
    });
  });

  describe('when the submit-time read of the list fails', () => {
    const bothOn = { [WORKER_ID]: true, [OTHER_ID]: true };
    const blockedWorker = {
      ...cachedList.workers[0],
      blockingReasons: ['context_engine_disabled'],
    };
    const allowedWorker = { ...cachedList.workers[1], blockingReasons: [] };

    it('falls back to the cached list: a cached-blocked worker is never sent as on, saving ends', async () => {
      const { patch, get, onSuccess, onSavingChange, enable, result } = setup(
        { ok: true, serviceAccountId: 'kibana/new' },
        {
          cached: { workers: [blockedWorker, allowedWorker] },
          getError: new Error('network down'),
          enabled: bothOn,
        }
      );

      await enable();

      expect(get).toHaveBeenCalledTimes(1);
      expect(mockEnsureWorkerServiceAccounts.mock.lastCall?.[2]).toEqual([OTHER_ID]);
      expect(
        patch.mock.calls.filter(([url]) => url === buildWorkerUrl(WORKER_ID)).map(patchBody)
      ).toEqual([{ enabled: false }]);
      expect(patch.mock.calls.some(([url]) => url === buildWorkerUrl(OTHER_ID))).toBe(true);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onSavingChange).toHaveBeenLastCalledWith(false);
      expect(result.current.isSaving).toBe(false);
    });

    it('reports the 400 for a worker whose dependency changed after the cached read, and stays usable', async () => {
      const { patch, addError, onSuccess, onSavingChange, enable, result } = setup(
        { ok: true, serviceAccountId: 'kibana/new' },
        {
          cached: { workers: [{ ...blockedWorker, blockingReasons: [] }, allowedWorker] },
          getError: new Error('network down'),
          enabled: bothOn,
        }
      );
      patch.mockImplementation(async (url: string) => {
        if (url === buildWorkerUrl(WORKER_ID)) {
          throw Object.assign(new Error('Rule Coverage needs Context Engine.'), {
            request: {},
            response: { status: 400 },
          });
        }
        return { worker: { settingsRevision: 8 } };
      });

      await enable();

      expect(addError).toHaveBeenCalledTimes(1);
      expect(onSuccess).not.toHaveBeenCalled();
      // Partial success keeps the landing page's save lock on purpose, but the hook is not stuck.
      expect(onSavingChange).toHaveBeenLastCalledWith(true);
      expect(result.current.isSaving).toBe(false);
    });
  });
});
