/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQueryClient } from '@kbn/react-query';

import type { api_entity_analytics_watchlists_management_create_gen_CreateWatchlistRequestBodyInput as CreateWatchlistRequestBodyInput } from '@kbn/security-solution-entity-analytics-common';
import { useKibana } from '../../../../../common/lib/kibana';
import { useEntityAnalyticsRoutes } from '../../../../api/api';
import {
  buildExecutionContext,
  EA_EXECUTION_CONTEXT_NAMES,
} from '../../../../../common/utils/execution_context';
import { GET_WATCHLISTS_QUERY_KEY } from '../../../../api/hooks/use_get_watchlists';
import { getApiErrorMessage } from '../utils';

const WATCHLIST_CREATE_CONTEXT = buildExecutionContext(
  EA_EXECUTION_CONTEXT_NAMES.WATCHLISTS,
  'watchlist_create'
);

export interface UseCreateWatchlistOptions {
  watchlist: CreateWatchlistRequestBodyInput;
  spaceId?: string;
  onSuccess?: () => void;
}

export const useCreateWatchlist = ({
  watchlist,
  spaceId,
  onSuccess,
}: UseCreateWatchlistOptions) => {
  const queryClient = useQueryClient();
  const {
    notifications: { toasts },
  } = useKibana().services;
  const { createWatchlist } = useEntityAnalyticsRoutes();

  return useMutation({
    mutationFn: () => createWatchlist(watchlist, WATCHLIST_CREATE_CONTEXT),
    onSuccess: async () => {
      toasts.addSuccess({
        title: i18n.translate(
          'xpack.securitySolution.entityAnalytics.watchlists.flyout.createSuccessTitle',
          {
            defaultMessage: 'Watchlist created successfully',
          }
        ),
        text: i18n.translate(
          'xpack.securitySolution.entityAnalytics.watchlists.flyout.createSuccessText',
          {
            defaultMessage: 'Entities in the Watchlist may take a few minutes to synchronize.',
          }
        ),
      });
      if (spaceId) {
        await queryClient.invalidateQueries({
          queryKey: ['watchlists-management-table', spaceId],
        });
      } else {
        await queryClient.invalidateQueries({ queryKey: ['watchlists-management-table'] });
      }
      await queryClient.invalidateQueries({ queryKey: GET_WATCHLISTS_QUERY_KEY });
      onSuccess?.();
    },
    onError: (error: Error) => {
      toasts.addError(error, {
        title: i18n.translate(
          'xpack.securitySolution.entityAnalytics.watchlists.flyout.createError',
          {
            defaultMessage: 'Failed to create watchlist',
          }
        ),
        toastMessage: getApiErrorMessage(error),
      });
    },
  });
};
