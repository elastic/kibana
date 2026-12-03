/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useQuery, type UseQueryResult } from '@kbn/react-query';
import { useEffect } from 'react';
import type { ListKiTypeCountsResponse } from '../../../common/http_api/knowledge_indicators';
import { listKiTypeCounts } from '../api/knowledge_indicators';
import { getErrorMessage } from '../utils/get_error_message';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

/** Stable key segment when `aiIndexId` is missing (`@kbn/react-query` does not export skipToken). */
const KI_TYPE_COUNTS_IDLE_KEY = '_idle' as const;

interface UseKiTypeCountsArgs {
  aiIndexId: string | undefined;
  types?: readonly string[];
  enabled?: boolean;
  notifyOnError?: boolean;
}

export const useKiTypeCounts = ({
  aiIndexId,
  types,
  enabled = true,
  notifyOnError = false,
}: UseKiTypeCountsArgs): UseQueryResult<ListKiTypeCountsResponse, Error> => {
  const {
    services: { http, notifications },
  } = useKibana();

  const canFetch = enabled && aiIndexId !== undefined;

  const queryResult = useQuery<ListKiTypeCountsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.kiTypeCounts(
      canFetch ? aiIndexId : KI_TYPE_COUNTS_IDLE_KEY,
      types
    ),
    queryFn: ({ signal }) => {
      if (aiIndexId === undefined) {
        throw new Error('AI index id is required');
      }
      return listKiTypeCounts(http, {
        aiIndexId,
        ...(types !== undefined && types.length > 0 ? { types: [...types] } : {}),
        signal,
      });
    },
    enabled: canFetch,
    refetchOnWindowFocus: false,
  });

  const { error, isLoading } = queryResult;

  useEffect(() => {
    if (!notifyOnError || isLoading || !error) {
      return;
    }

    const toastMessage = getErrorMessage(error);
    notifications.toasts.addError(error, {
      title: i18n.translate('xpack.contextEngine.kiTypeCounts.loadErrorTitle', {
        defaultMessage: 'Unable to load Knowledge document types',
      }),
      ...(toastMessage ? { toastMessage } : {}),
    });
  }, [error, isLoading, notifyOnError, notifications]);

  return queryResult;
};
