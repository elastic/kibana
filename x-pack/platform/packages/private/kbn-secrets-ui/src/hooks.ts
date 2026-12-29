/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { UseMutationResult, UseQueryResult } from '@kbn/react-query';
import type {
  CreateSecretParams,
  DeleteSecretParams,
  SecretMetadata,
  SecretsListResponse,
  UpdateSecretParams,
} from '@kbn/secrets';
import { getSecretsErrorMessage } from './api';
import type { SecretsHttpError } from './api';
import { useSecretsUiServices } from './services';

/** Shared by everything that reads or changes the secrets, so that a change refreshes them all. */
const SECRETS_QUERY_KEY = ['secrets'] as const;

/** Loads the secrets of the feature, without their values. `enabled: false` loads nothing. */
export const useSecrets = ({ enabled = true }: { enabled?: boolean } = {}): UseQueryResult<
  SecretsListResponse,
  SecretsHttpError
> => {
  const { api } = useSecretsUiServices();
  return useQuery<SecretsListResponse, SecretsHttpError>({
    queryKey: SECRETS_QUERY_KEY,
    queryFn: api.listSecrets,
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
  });
};

/** Refreshes the secrets of the feature after a change, and tells the user that it succeeded. */
const useOnSecretChanged = (): ((successMessage: string) => void) => {
  const { notifications } = useSecretsUiServices();
  const queryClient = useQueryClient();
  return (successMessage) => {
    queryClient.invalidateQueries({ queryKey: SECRETS_QUERY_KEY });
    notifications.toasts.addSuccess(successMessage);
  };
};

/** A mutation keeps the value it sent in the shared cache, so it is dropped once nothing observes it. */
const VALUE_MUTATION_CACHE_TIME = 0;

/** Creates a secret, leaving a failure to the caller, which shows it next to the fields that caused it. */
export const useCreateSecret = (): UseMutationResult<
  SecretMetadata,
  SecretsHttpError,
  CreateSecretParams
> => {
  const { api } = useSecretsUiServices();
  const onSecretChanged = useOnSecretChanged();
  return useMutation<SecretMetadata, SecretsHttpError, CreateSecretParams>({
    mutationFn: api.createSecret,
    cacheTime: VALUE_MUTATION_CACHE_TIME,
    onSuccess: (_data, { name }) =>
      onSecretChanged(
        i18n.translate('xpack.secretsUi.createSuccessToastTitle', {
          defaultMessage: 'Secret "{name}" created',
          values: { name },
        })
      ),
  });
};

/** Updates the value of a secret, its description, or both, leaving a failure to the caller as a create does. */
export const useUpdateSecret = (): UseMutationResult<
  SecretMetadata,
  SecretsHttpError,
  UpdateSecretParams
> => {
  const { api } = useSecretsUiServices();
  const onSecretChanged = useOnSecretChanged();
  return useMutation<SecretMetadata, SecretsHttpError, UpdateSecretParams>({
    mutationFn: api.updateSecret,
    cacheTime: VALUE_MUTATION_CACHE_TIME,
    onSuccess: (_data, { name }) =>
      onSecretChanged(
        i18n.translate('xpack.secretsUi.updateSuccessToastTitle', {
          defaultMessage: 'Secret "{name}" updated',
          values: { name },
        })
      ),
  });
};

/** Deletes a secret. A failure is reported in a toast, because the confirmation closes. */
export const useDeleteSecret = (): UseMutationResult<
  void,
  SecretsHttpError,
  DeleteSecretParams
> => {
  const { api, notifications } = useSecretsUiServices();
  const onSecretChanged = useOnSecretChanged();
  return useMutation<void, SecretsHttpError, DeleteSecretParams>({
    mutationFn: api.deleteSecret,
    onSuccess: (_data, { name }) =>
      onSecretChanged(
        i18n.translate('xpack.secretsUi.deleteSuccessToastTitle', {
          defaultMessage: 'Secret "{name}" deleted',
          values: { name },
        })
      ),
    onError: (error, { name }) => {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.secretsUi.deleteErrorToastTitle', {
          defaultMessage: 'Failed to delete secret "{name}"',
          values: { name },
        }),
        text: getSecretsErrorMessage(error),
      });
    },
  });
};
