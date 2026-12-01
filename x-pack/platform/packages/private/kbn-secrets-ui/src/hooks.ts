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

/** Shared by everything that reads or changes the secrets of a feature, so that a change refreshes them all. */
const useSecretsQueryKey = (): readonly string[] => {
  const { queryKey } = useSecretsUiServices();
  return ['secrets', queryKey];
};

/** Loads the secrets of the feature, without their values. */
export const useSecrets = (): UseQueryResult<SecretsListResponse, SecretsHttpError> => {
  const { api } = useSecretsUiServices();
  return useQuery<SecretsListResponse, SecretsHttpError>({
    queryKey: useSecretsQueryKey(),
    queryFn: api.listSecrets,
    retry: false,
    refetchOnWindowFocus: true,
  });
};

/**
 * Creates a secret. A failure is left to the caller, because the form shows it next to the
 * fields that caused it.
 */
export const useCreateSecret = (): UseMutationResult<
  SecretMetadata,
  SecretsHttpError,
  CreateSecretParams
> => {
  const { api, notifications } = useSecretsUiServices();
  const queryClient = useQueryClient();
  const queryKey = useSecretsQueryKey();
  return useMutation<SecretMetadata, SecretsHttpError, CreateSecretParams>({
    mutationFn: api.createSecret,
    onSuccess: (_data, { name }) => {
      queryClient.invalidateQueries({ queryKey });
      notifications.toasts.addSuccess(
        i18n.translate('xpack.secretsUi.createSuccessToast', {
          defaultMessage: 'Secret "{name}" created',
          values: { name },
        })
      );
    },
  });
};

/**
 * Updates the value of a secret, its description, or both. A failure is left to the caller,
 * like for a create.
 */
export const useUpdateSecret = (): UseMutationResult<
  SecretMetadata,
  SecretsHttpError,
  UpdateSecretParams
> => {
  const { api, notifications } = useSecretsUiServices();
  const queryClient = useQueryClient();
  const queryKey = useSecretsQueryKey();
  return useMutation<SecretMetadata, SecretsHttpError, UpdateSecretParams>({
    mutationFn: api.updateSecret,
    onSuccess: (_data, { name }) => {
      queryClient.invalidateQueries({ queryKey });
      notifications.toasts.addSuccess(
        i18n.translate('xpack.secretsUi.updateSuccessToast', {
          defaultMessage: 'Secret "{name}" updated',
          values: { name },
        })
      );
    },
  });
};

/** Deletes a secret. A failure is reported in a toast, because the confirmation closes. */
export const useDeleteSecret = (): UseMutationResult<
  void,
  SecretsHttpError,
  DeleteSecretParams
> => {
  const { api, notifications } = useSecretsUiServices();
  const queryClient = useQueryClient();
  const queryKey = useSecretsQueryKey();
  return useMutation<void, SecretsHttpError, DeleteSecretParams>({
    mutationFn: api.deleteSecret,
    onSuccess: (_data, { name }) => {
      queryClient.invalidateQueries({ queryKey });
      notifications.toasts.addSuccess(
        i18n.translate('xpack.secretsUi.deleteSuccessToast', {
          defaultMessage: 'Secret "{name}" deleted',
          values: { name },
        })
      );
    },
    onError: (error, { name }) => {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.secretsUi.deleteErrorToast', {
          defaultMessage: 'Failed to delete secret "{name}"',
          values: { name },
        }),
        text: getSecretsErrorMessage(error),
      });
    },
  });
};
