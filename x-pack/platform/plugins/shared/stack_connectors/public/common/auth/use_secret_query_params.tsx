/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { useKibana } from '@kbn/triggers-actions-ui-plugin/public';
import { useQuery, type UseQueryOptions } from '@kbn/react-query';

import { buildPath, type IHttpFetchError, type ResponseErrorBody } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { INTERNAL_BASE_STACK_CONNECTORS_API_PATH } from '../../../common';

type ServerError = IHttpFetchError<ResponseErrorBody>;

export function useSecretQueryParams(
  connectorId?: string,
  isEdit: boolean = false,
  queryOptions?: UseQueryOptions<string[], ServerError>
) {
  const {
    http,
    notifications: { toasts },
  } = useKibana().services;

  return useQuery<string[], ServerError>(
    ['secretQueryParams', connectorId],
    async () => {
      return await http.get<string[]>(
        buildPath(`${INTERNAL_BASE_STACK_CONNECTORS_API_PATH}/{connectorId}/secret_query_params`, {
          connectorId,
        })
      );
    },
    {
      enabled: isEdit && Boolean(connectorId),
      initialData: [],
      refetchOnMount: 'always',
      onError: (error: ServerError) => {
        toasts.addError(error.body?.message ? new Error(error.body.message) : error, {
          title: i18n.translate(
            'xpack.stackConnectors.public.common.errorFetchingSecretQueryParams',
            {
              defaultMessage: 'Error fetching secret query parameters',
            }
          ),
        });
      },
      ...queryOptions,
    }
  );
}
export type UseSecretQueryParams = ReturnType<typeof useSecretQueryParams>;
