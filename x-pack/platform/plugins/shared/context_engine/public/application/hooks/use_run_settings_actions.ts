/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useCallback, useState } from 'react';
import type {
  DryRunRunSettingsResponse,
  PutRunSettingsRequest,
  PutRunSettingsResponse,
} from '../../../common/http_api/run_settings';
import {
  dryRunRunSettings,
  pauseRunSettings,
  putRunSettings,
  putRunSettingsWorkflow,
  resumeRunSettings,
} from '../api/run_settings';
import { getErrorMessage } from '../utils/get_error_message';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

const errorTitle = i18n.translate('xpack.contextEngine.runSettings.errorTitle', {
  defaultMessage: 'Unable to change the run settings',
});

/**
 * Changes to the run settings of an AI index. The UI writes workflows only through these calls.
 * Each resolves to the new settings, or `undefined` after a toast when it failed.
 */
export const useRunSettingsActions = (aiIndexId: string) => {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();
  const [pendingCount, setPendingCount] = useState(0);

  const refresh = useCallback(
    (data: PutRunSettingsResponse | undefined) => {
      if (data) {
        queryClient.setQueryData(contextEngineQueryKeys.aiIndex.runSettings(aiIndexId), data);
      }
      queryClient.invalidateQueries({ queryKey: contextEngineQueryKeys.aiIndex.detail(aiIndexId) });
      queryClient.invalidateQueries({
        queryKey: contextEngineQueryKeys.aiIndex.dreaming(aiIndexId),
      });
      queryClient.invalidateQueries({ queryKey: ['context_engine', 'workflow_summaries'] });
    },
    [aiIndexId, queryClient]
  );

  const run = useCallback(
    async <T extends PutRunSettingsResponse | DryRunRunSettingsResponse>(
      call: () => Promise<T>
    ): Promise<T | undefined> => {
      setPendingCount((count) => count + 1);
      try {
        const result = await call();
        if ('warnings' in result && result.warnings.length > 0) {
          notifications.toasts.addWarning({
            title: i18n.translate('xpack.contextEngine.runSettings.warningTitle', {
              defaultMessage: 'Saved, but some automations were not updated',
            }),
            text: result.warnings.join('\n'),
          });
        }
        if ('budget' in result) {
          refresh(result);
        }
        return result;
      } catch (error) {
        notifications.toasts.addError(error as Error, {
          title: errorTitle,
          toastMessage: getErrorMessage(error),
        });
        return undefined;
      } finally {
        setPendingCount((count) => count - 1);
      }
    },
    [notifications, refresh]
  );

  return {
    isBusy: pendingCount > 0,
    save: useCallback(
      (body: PutRunSettingsRequest) => run(() => putRunSettings(http, { aiIndexId, body })),
      [aiIndexId, http, run]
    ),
    dryRun: useCallback(
      (body: PutRunSettingsRequest) => run(() => dryRunRunSettings(http, { aiIndexId, body })),
      [aiIndexId, http, run]
    ),
    pause: useCallback(
      () => run(() => pauseRunSettings(http, { aiIndexId })),
      [aiIndexId, http, run]
    ),
    resume: useCallback(
      () => run(() => resumeRunSettings(http, { aiIndexId })),
      [aiIndexId, http, run]
    ),
    setSchedule: useCallback(
      async (workflowId: string, interval: string) => {
        const result = await run(async () => {
          const settings = await putRunSettingsWorkflow(http, { aiIndexId, workflowId, interval });
          return { ...settings, warnings: [] };
        });
        return result !== undefined;
      },
      [aiIndexId, http, run]
    ),
  };
};
