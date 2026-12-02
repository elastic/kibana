/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { MutationKey } from '@kbn/react-query';
import { useIsMutating, useMutation, useQueryClient } from '@kbn/react-query';
import { useCallback } from 'react';
import type { AiIndexDreamingConfig, GetAiIndexDreamingResponse } from '../../../common/dreaming';
import { setAiIndexDreaming } from '../api/ai_indices';
import { getErrorMessage } from '../utils/get_error_message';
import { contextEngineMutationKeys, contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

/** Replaces an AI index's dreaming config, as a save of the given kind. */
export const useDreamingConfigMutation = (aiIndexId: string, mutationKey: MutationKey) => {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const { mutateAsync } = useMutation<GetAiIndexDreamingResponse, Error, AiIndexDreamingConfig>({
    mutationKey,
    mutationFn: (config) => setAiIndexDreaming(http, { aiIndexId, config }),
    // Returns the reload, so the save counts as running until the AI index shows the change.
    onSuccess: async (data) => {
      // A load started during the save would put the old config back over the saved one.
      await queryClient.cancelQueries({
        queryKey: contextEngineQueryKeys.aiIndex.dreaming(aiIndexId),
        exact: true,
      });
      queryClient.setQueryData(contextEngineQueryKeys.aiIndex.dreaming(aiIndexId), data);
      queryClient.invalidateQueries({ queryKey: contextEngineQueryKeys.aiIndex.list() });
      return queryClient.invalidateQueries({
        queryKey: contextEngineQueryKeys.aiIndex.detail(aiIndexId),
        exact: true,
      });
    },
    onError: (error) => {
      const toastMessage = getErrorMessage(error);
      notifications.toasts.addError(error, {
        title: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.saveErrorTitle', {
          defaultMessage: 'Unable to save the dreaming config',
        }),
        ...(toastMessage ? { toastMessage } : {}),
      });
    },
  });

  const saveConfig = useCallback(
    async (config: AiIndexDreamingConfig): Promise<boolean> => {
      try {
        await mutateAsync(config);
        return true;
      } catch {
        return false;
      }
    },
    [mutateAsync]
  );

  // Read from the cache, not the hook: a save started before a remount is still shown.
  const isSaving = useIsMutating({ mutationKey }) > 0;

  return { saveConfig, isSaving };
};

/**
 * Replaces an AI index's dreaming config. Resolves to whether it saved; a failure shows a toast.
 */
export const useSaveDreamingConfig = (aiIndexId: string) =>
  useDreamingConfigMutation(aiIndexId, contextEngineMutationKeys.aiIndex.saveDreaming(aiIndexId));
