/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import type { SecretMetadata } from '@kbn/secrets';
import { useCreateSecret, useDeleteSecret, useSecrets, useUpdateSecret } from './hooks';
import {
  createSecretsApiMock,
  createSecretsUiWrapper,
  createTestQueryClient,
} from './test_helpers';

const secret: SecretMetadata = {
  name: 'api_key',
  description: 'Used by X',
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

/** What the server answers with, which is what the hooks read to report a failure. */
const httpError = (message: string) =>
  Object.assign(new Error('Request failed'), { body: { message } });

/** The list next to the mutation, to see whether a change refreshes it. */
const setup = () => {
  const api = createSecretsApiMock();
  api.listSecrets.mockResolvedValue({ secrets: [secret], authors: [] });
  const { Wrapper, notifications } = createSecretsUiWrapper({ api });
  return { api, notifications, Wrapper };
};

describe('useSecrets', () => {
  it('loads the secrets of the feature', async () => {
    const { Wrapper } = setup();

    const { result } = renderHook(() => useSecrets(), { wrapper: Wrapper });

    await waitFor(() =>
      expect(result.current.data).toStrictEqual({ secrets: [secret], authors: [] })
    );
  });

  it('reports a failed load without retrying it', async () => {
    const { api, Wrapper } = setup();
    api.listSecrets.mockRejectedValue(httpError('Not allowed'));

    const { result } = renderHook(() => useSecrets(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(api.listSecrets).toHaveBeenCalledTimes(1);
  });
});

describe('useCreateSecret', () => {
  const params = { name: 'api_key', value: 'correct-horse-battery-staple' };

  it('sends the secret, refreshes the list and confirms in a toast', async () => {
    const { api, notifications, Wrapper } = setup();
    api.createSecret.mockResolvedValue(secret);
    const { result } = renderHook(() => ({ secrets: useSecrets(), mutation: useCreateSecret() }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.secrets.data).toBeDefined());

    await act(() => result.current.mutation.mutateAsync(params));

    expect(api.createSecret).toHaveBeenCalledWith(params);
    await waitFor(() => expect(api.listSecrets).toHaveBeenCalledTimes(2));
    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith('Secret "api_key" created');
  });

  it('leaves a failure to the caller: no toast, and the list is not refreshed', async () => {
    const { api, notifications, Wrapper } = setup();
    api.createSecret.mockRejectedValue(httpError('A secret with this name already exists'));
    const { result } = renderHook(() => ({ secrets: useSecrets(), mutation: useCreateSecret() }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.secrets.data).toBeDefined());

    await act(() => result.current.mutation.mutateAsync(params).catch(() => undefined));

    await waitFor(() => expect(result.current.mutation.error).toBeTruthy());
    expect(notifications.toasts.addSuccess).not.toHaveBeenCalled();
    expect(notifications.toasts.addDanger).not.toHaveBeenCalled();
    expect(api.listSecrets).toHaveBeenCalledTimes(1);
  });

  it('does not keep the value in the shared cache once the caller is gone', async () => {
    const api = createSecretsApiMock();
    api.createSecret.mockResolvedValue(secret);
    const queryClient = createTestQueryClient();
    const { Wrapper } = createSecretsUiWrapper({ api, queryClient });
    const { result, unmount } = renderHook(() => useCreateSecret(), { wrapper: Wrapper });

    await act(() => result.current.mutateAsync(params));
    unmount();

    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0));
  });
});

describe('useUpdateSecret', () => {
  const params = { name: 'api_key', description: 'Changed' };

  it('sends the changes, refreshes the list and confirms in a toast', async () => {
    const { api, notifications, Wrapper } = setup();
    api.updateSecret.mockResolvedValue(secret);
    const { result } = renderHook(() => ({ secrets: useSecrets(), mutation: useUpdateSecret() }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.secrets.data).toBeDefined());

    await act(() => result.current.mutation.mutateAsync(params));

    expect(api.updateSecret).toHaveBeenCalledWith(params);
    await waitFor(() => expect(api.listSecrets).toHaveBeenCalledTimes(2));
    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith('Secret "api_key" updated');
  });
});

describe('useDeleteSecret', () => {
  it('deletes the secret, refreshes the list and confirms in a toast', async () => {
    const { api, notifications, Wrapper } = setup();
    api.deleteSecret.mockResolvedValue(undefined);
    const { result } = renderHook(() => ({ secrets: useSecrets(), mutation: useDeleteSecret() }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.secrets.data).toBeDefined());

    await act(() => result.current.mutation.mutateAsync({ name: 'api_key' }));

    expect(api.deleteSecret).toHaveBeenCalledWith({ name: 'api_key' });
    await waitFor(() => expect(api.listSecrets).toHaveBeenCalledTimes(2));
    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith('Secret "api_key" deleted');
  });

  it('reports a failure in a toast with the message of the server, and does not refresh the list', async () => {
    const { api, notifications, Wrapper } = setup();
    api.deleteSecret.mockRejectedValue(httpError('Secret "api_key" not found'));
    const { result } = renderHook(() => ({ secrets: useSecrets(), mutation: useDeleteSecret() }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.secrets.data).toBeDefined());

    await act(() =>
      result.current.mutation.mutateAsync({ name: 'api_key' }).catch(() => undefined)
    );

    expect(notifications.toasts.addDanger).toHaveBeenCalledWith({
      title: 'Failed to delete secret "api_key"',
      text: 'Secret "api_key" not found',
    });
    expect(notifications.toasts.addSuccess).not.toHaveBeenCalled();
    expect(api.listSecrets).toHaveBeenCalledTimes(1);
  });
});
