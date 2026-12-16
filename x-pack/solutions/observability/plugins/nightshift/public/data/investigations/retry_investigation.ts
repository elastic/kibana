/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQueryClient } from '@kbn/react-query';
import type { NightshiftInvestigationsPublicStart } from '@kbn/nightshift-investigations-plugin/public';
import { getFormattedError } from '../../common/errors';
import { useKibana } from '../../hooks/use_kibana';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';

type InvestigationsClient = NightshiftInvestigationsPublicStart['investigationsClient'];

/** Runs the investigation's latest failed run again, as a follow-up on the same investigation. */
export const retryInvestigation = async (
  investigationsClient: InvestigationsClient,
  investigationId: string
): Promise<void> => {
  await investigationsClient.fetch('POST /internal/nightshift/investigations/{id}/_retry', {
    params: { path: { id: investigationId } },
    // Closing the flyout must not abort a retry that is already in flight.
    signal: null,
  });
};

/** Retries an investigation from the list, refreshing the lists once the request settles. */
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
      await retryInvestigation(nightshiftInvestigations.investigationsClient, investigationId);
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
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY }),
  });

  return { retry: mutation.mutate, isRetrying: mutation.isLoading };
};
