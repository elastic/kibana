/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { useKibana } from '../../../hooks/use_kibana';
import { usePluginContext } from '../../../hooks/use_plugin_context';

export const GLOBAL_SETTINGS_QUERY_KEY = ['getSloGlobalSettings'] as const;

type ServerError = IHttpFetchError<ResponseErrorBody>;

interface UseGetGlobalSettingsResponse {
  data: GetSLOGlobalSettingsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  refetch: () => Promise<void>;
}

export const useGetGlobalSettings = (): UseGetGlobalSettingsResponse => {
  const {
    notifications: { toasts },
  } = useKibana().services;
  const { sloClient } = usePluginContext();
  const { data, isLoading, isError, isFetching, refetch } = useQuery<
    GetSLOGlobalSettingsResponse,
    ServerError
  >({
    queryKey: GLOBAL_SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) =>
      sloClient.fetch('GET /api/observability/slo_settings/global 2023-10-31', { signal }),
    retry: false,
    refetchOnWindowFocus: false,
  });

  // A failed first read hides the Global tab; a failed refresh keeps the cached settings.
  const refresh = async (): Promise<void> => {
    const { error } = await refetch();
    if (error) {
      toasts.addError(new Error(error.body?.message ?? error.message), {
        title: i18n.translate('xpack.slo.globalSettings.refreshErrorNotification', {
          defaultMessage: 'Something went wrong while refreshing the global SLO settings',
        }),
      });
    }
  };

  return { data, isLoading, isError, isFetching, refetch: refresh };
};
