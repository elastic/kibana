/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQueryClient, type QueryClient } from '@kbn/react-query';
import type { NightshiftInvestigationsPublicStart } from '@kbn/nightshift-investigations-plugin/public';
import { getFormattedError } from '../../common/errors';
import { useKibana } from '../../hooks/use_kibana';
import { invalidateSignificantEventQueries } from '../significant_events/invalidate_significant_event_queries';
import { markInvestigationStarted } from '../significant_events/recent_investigation_start';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';

type InvestigationsClient = NightshiftInvestigationsPublicStart['investigationsClient'];

/**
 * Runs the investigation's latest failed run again, as a follow-up on the same investigation, then
 * refreshes the investigations and events lists. An accepted retry also makes the events lists poll
 * for a minute, as a start does, so an event's Failed state turns into In progress without a reload.
 */
export const retryInvestigation = async (
  investigationsClient: InvestigationsClient,
  queryClient: QueryClient,
  investigationId: string
): Promise<void> => {
  try {
    await investigationsClient.fetch('POST /internal/nightshift/investigations/{id}/_retry', {
      params: { path: { id: investigationId } },
      // Closing the flyout must not abort a retry that is already in flight.
      signal: null,
    });
    markInvestigationStarted(queryClient);
  } finally {
    void Promise.all([
      invalidateSignificantEventQueries(queryClient),
      queryClient.invalidateQueries({ queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY }),
    ]);
  }
};

/** Retries an investigation from the list. */
export const useRetryInvestigation = () => {
  const {
    notifications: { toasts },
    nightshiftInvestigations,
  } = useKibana().services;
  const queryClient = useQueryClient();

  const mutation = useMutation<void, Error, string>({
    mutationFn: async (investigationId) => {
      if (!nightshiftInvestigations) {
        throw new Error(
          i18n.translate('xpack.nightshift.retryInvestigation.unavailableError', {
            defaultMessage: 'Investigations are not available.',
          })
        );
      }
      await retryInvestigation(
        nightshiftInvestigations.investigationsClient,
        queryClient,
        investigationId
      );
    },
    onSuccess: () => {
      toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.retryInvestigation.successToastTitle', {
          defaultMessage: 'Retrying the investigation',
        }),
      });
    },
    onError: (error) => {
      toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.retryInvestigation.errorToastTitle', {
          defaultMessage: 'Could not retry the investigation',
        }),
      });
    },
  });

  return { retry: mutation.mutate, isRetrying: mutation.isLoading };
};
