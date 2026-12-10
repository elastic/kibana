/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { OwnershipPurgeCounts } from '@kbn/nightshift-investigations-plugin/common';
import { AUTOMATIONS_QUERY_KEY } from '../../../data/query_keys';
import { useKibana } from '../../../hooks/use_kibana';
import { getFormattedError } from '../../../common/errors';

const previewKey = ['nightshift.ownership', 'purge', 'preview'] as const;

const useClient = () => useKibana().services.nightshiftInvestigations?.investigationsClient;

/** Counts the teams and services a purge would delete; read when the dialog opens. */
export const useOwnershipPurgePreview = (enabled: boolean) => {
  const client = useClient();
  return useQuery<OwnershipPurgeCounts, Error>({
    queryKey: previewKey,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/nightshift/ownership/_purge/preview', {
        signal: signal ?? null,
      }) as Promise<OwnershipPurgeCounts>,
    enabled: client !== undefined && enabled,
    cacheTime: 0,
    staleTime: 0,
  });
};

export const usePurgeOwnership = () => {
  const client = useClient();
  const queryClient = useQueryClient();
  const { toasts } = useKibana().services.notifications;

  return useMutation<OwnershipPurgeCounts, Error, void>({
    mutationFn: () =>
      client!.fetch('POST /internal/nightshift/ownership/_purge', {
        signal: null,
      }) as Promise<OwnershipPurgeCounts>,
    onSuccess: ({ teams, services }) => {
      // Team and service lists, the team filter and the wiki graph all read these records.
      // Automations keep their own team field — purge clears it, so refetch that list too.
      queryClient.invalidateQueries({ queryKey: ['nightshift.ownership'] });
      queryClient.invalidateQueries({ queryKey: ['nightshift'] });
      queryClient.invalidateQueries({ queryKey: AUTOMATIONS_QUERY_KEY });
      toasts.addSuccess(
        i18n.translate('xpack.nightshift.settings.ownershipPurge.successToast', {
          defaultMessage:
            'Purged {teams, plural, one {# team} other {# teams}} and {services, plural, one {# service} other {# services}}',
          values: { teams, services },
        })
      );
    },
    onError: (error) =>
      toasts.addDanger({
        title: i18n.translate('xpack.nightshift.settings.ownershipPurge.errorToastTitle', {
          defaultMessage: 'Failed to purge teams and services',
        }),
        text: getFormattedError(error).message,
      }),
  });
};
