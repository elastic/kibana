/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@kbn/react-query';
import { useCreateSecret } from '@kbn/secrets-ui';
import { createSecretMetadataMock } from './secret_metadata.mock';
import { useEditorSecrets } from './use_editor_secrets';
import { SECRETS_CAPABILITIES_ID } from '../../../../common';
import { createStartServicesMock } from '../../../mocks';
import { getTestProvider } from '../../../shared/mocks/test_providers';

/** Services where secrets are enabled or not, and the space holds secrets with these names. */
const createServices = ({ enabled, names }: { enabled: boolean; names: string[] }) => {
  const services = createStartServicesMock();
  services.application.capabilities = {
    ...services.application.capabilities,
    [SECRETS_CAPABILITIES_ID]: { enabled },
  };
  services.http.get.mockImplementation(async () => ({
    secrets: names.map((name) => createSecretMetadataMock(name)),
  }));
  return services;
};

describe('useEditorSecrets', () => {
  it('is undefined and loads nothing while secrets are disabled', () => {
    const services = createServices({ enabled: false, names: ['token'] });

    const { result } = renderHook(useEditorSecrets, { wrapper: getTestProvider({ services }) });

    expect(result.current).toBeUndefined();
    expect(services.http.get).not.toHaveBeenCalled();
  });

  it('gives the secrets of the space once they load', async () => {
    const services = createServices({ enabled: true, names: ['token'] });

    const { result } = renderHook(useEditorSecrets, { wrapper: getTestProvider({ services }) });

    expect(result.current).toEqual({ list: undefined });
    await waitFor(() => expect(result.current?.list).toEqual([createSecretMetadataMock('token')]));
  });

  it('gives no list when the secrets fail to load', async () => {
    const services = createServices({ enabled: true, names: [] });
    services.http.get.mockRejectedValue(new Error('Forbidden'));
    const silentQueryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    const { result } = renderHook(useEditorSecrets, {
      wrapper: getTestProvider({ services, queryClient: silentQueryClient }),
    });

    await waitFor(() => expect(services.http.get).toHaveBeenCalled());
    expect(result.current).toEqual({ list: undefined });
  });

  it('gives no list when the secrets fail to refresh, rather than an out of date one', async () => {
    const services = createServices({ enabled: true, names: ['token'] });
    services.http.post.mockResolvedValue(createSecretMetadataMock('created'));
    const silentQueryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const { result } = renderHook(
      () => ({ editorSecrets: useEditorSecrets(), createSecret: useCreateSecret() }),
      { wrapper: getTestProvider({ services, queryClient: silentQueryClient }) }
    );
    await waitFor(() => expect(result.current.editorSecrets?.list).toHaveLength(1));

    services.http.get.mockRejectedValue(new Error('Forbidden'));
    await act(() =>
      result.current.createSecret.mutateAsync({ name: 'created', value: 'long-enough-value' })
    );

    await waitFor(() => expect(result.current.editorSecrets?.list).toBeUndefined());
  });

  it('refreshes after a secret is created', async () => {
    const names = ['token'];
    const services = createServices({ enabled: true, names });
    services.http.post.mockImplementation(async () => {
      names.push('created');
      return createSecretMetadataMock('created');
    });

    const { result } = renderHook(
      () => ({ editorSecrets: useEditorSecrets(), createSecret: useCreateSecret() }),
      { wrapper: getTestProvider({ services }) }
    );
    await waitFor(() => expect(result.current.editorSecrets?.list).toHaveLength(1));

    await act(() =>
      result.current.createSecret.mutateAsync({ name: 'created', value: 'long-enough-value' })
    );

    await waitFor(() =>
      expect(result.current.editorSecrets?.list?.map(({ name }) => name)).toEqual([
        'token',
        'created',
      ])
    );
  });
});
