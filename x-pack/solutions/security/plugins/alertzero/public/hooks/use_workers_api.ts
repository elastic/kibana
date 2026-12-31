/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@kbn/react-query';
import type { HttpStart, IToasts } from '@kbn/core/public';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { i18n } from '@kbn/i18n';
import { API_VERSIONS, ALERTZERO_WORKERS_URL, buildWorkerUrl } from '@kbn/alertzero-common';
import type {
  ListWorkersResponse,
  UpdateWorkerRequestBody,
  UpdateWorkerResponse,
  Worker,
} from '@kbn/alertzero-common';
import { retryOnTransientError } from './retry_on_transient_error';
import { invalidateHuntThreatIntelSupplyStatus } from './hunt/use_hunt_threat_intel_supply';
import { queryKeys } from '../query_keys';
import type { ReportToastError } from '../telemetry';
import { classifyError, useReportToastError } from '../telemetry';

export const fetchWorkers = (http: HttpStart): Promise<ListWorkersResponse> =>
  http.get<ListWorkersResponse>(ALERTZERO_WORKERS_URL, { version: API_VERSIONS.internal.v1 });

/** Reloads the Worker list (and its `blockingReasons`); call it after any dependency change. */
export const invalidateWorkerList = (queryClient: QueryClient): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: queryKeys.workers.list() });

export const useWorkers = () => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.workers.list(),
    queryFn: () => fetchWorkers(services.http!),
    keepPreviousData: true,
    retry: retryOnTransientError,
    // Dependencies can be set up outside the app, so returning to the page or tab re-reads them.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
};

const WORKER_SETTINGS_CONFLICT_MESSAGE = i18n.translate(
  'xpack.alertzero.workerSettingsConflictErrorMessage',
  { defaultMessage: 'Worker settings changed; reload and try again' }
);

const WORKER_SETTINGS_FORBIDDEN_MESSAGE = i18n.translate(
  'xpack.alertzero.workerSettingsForbiddenErrorMessage',
  { defaultMessage: 'You do not have permission to update this worker' }
);

const WORKER_UPDATE_ERROR_TITLE = i18n.translate('xpack.alertzero.workerUpdateErrorMessage', {
  defaultMessage: "Couldn't update the Worker",
});

/** Shows the toast for a failed Worker update, and reports it when given `reportShown`. */
export const notifyWorkerUpdateError = (
  toasts: IToasts,
  error: unknown,
  reportShown?: ReportToastError
): void => {
  reportShown?.(classifyError(error));
  const status = isHttpFetchError(error) ? error.response?.status : undefined;
  if (status === 409) {
    toasts.addWarning(WORKER_SETTINGS_CONFLICT_MESSAGE);
    return;
  }
  if (status === 403) {
    toasts.addDanger(WORKER_SETTINGS_FORBIDDEN_MESSAGE);
    return;
  }
  const cause = error instanceof Error ? error : new Error(String(error));
  const body = isHttpFetchError(error)
    ? (error.body as { message?: unknown } | undefined)
    : undefined;
  toasts.addError(cause, {
    title: WORKER_UPDATE_ERROR_TITLE,
    ...(typeof body?.message === 'string' ? { toastMessage: body.message } : {}),
  });
};

const replaceWorkerInList = (
  queryClient: QueryClient,
  queryKey: ReturnType<typeof queryKeys.workers.list>,
  next: Worker
): void => {
  const current = queryClient.getQueryData<ListWorkersResponse>(queryKey);
  if (!current) {
    return;
  }
  queryClient.setQueryData<ListWorkersResponse>(queryKey, {
    ...current,
    workers: current.workers.map((worker) => (worker.id === next.id ? next : worker)),
  });
};

/**
 * Patches one Worker. Callers pass only the fields that changed; a `settings` patch must carry
 * the `settingsRevision` its draft was built from, so a stale draft is refused rather than
 * silently re-based onto whatever revision is in the cache.
 */
export const useUpdateWorker = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.workers.list();
  // Only the Watch settings page updates Workers through this hook.
  const reportShown = useReportToastError('watch_settings');

  return useMutation({
    mutationFn: ({
      workerId,
      patch,
    }: {
      workerId: string;
      patch: UpdateWorkerRequestBody;
    }): Promise<UpdateWorkerResponse> =>
      services.http!.patch<UpdateWorkerResponse>(buildWorkerUrl(workerId), {
        version: API_VERSIONS.internal.v1,
        body: JSON.stringify(patch),
      }),
    // Only the confirmed Worker touches the cache; nothing is written before the server answers.
    onSuccess: (data) => {
      replaceWorkerInList(queryClient, queryKey, data.worker);
    },
    onError: (error) => {
      notifyWorkerUpdateError(services.notifications!.toasts, error, reportShown);
    },
    // Awaited so mutateAsync resolves after the reload attempt. A failed reload surfaces as the
    // workers query error, which the Watch page uses to block Save.
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey });
      // Hunt enable/disable/settings can change TI supply; refresh when present.
      await invalidateHuntThreatIntelSupplyStatus(queryClient);
      // The coverage answer switches between the last sweep and the role as the worker changes.
      await queryClient.invalidateQueries({ queryKey: queryKeys.huntWorkerIndexCoverage.all });
    },
  });
};
