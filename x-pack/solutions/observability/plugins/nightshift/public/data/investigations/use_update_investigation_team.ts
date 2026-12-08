/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  sharedInvestigationTeamUrl,
} from './shared_investigations_api';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';

export const useUpdateInvestigationTeam = () => {
  const { http, notifications } = useKibana().services;
  const queryClient = useQueryClient();

  const refresh = useCallback(
    () => queryClient.invalidateQueries(NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY),
    [queryClient]
  );

  const showError = useCallback(
    (error: unknown) => {
      const body = (error as { body?: { message?: string } })?.body;
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.nightshift.team.updateFailed', {
          defaultMessage: 'Could not update the team',
        }),
        text: body?.message ?? (error instanceof Error ? error.message : undefined),
      });
    },
    [notifications]
  );

  /** Sets (or with null clears) the team of one investigation; a person's choice, so confirmed. */
  const setTeam = useCallback(
    async (id: string, team: string | null, options: { automatic?: boolean } = {}) => {
      try {
        await http.put(sharedInvestigationTeamUrl(id), {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          body: JSON.stringify({ team, ...(options.automatic ? { automatic: true } : {}) }),
        });
        await refresh();
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    },
    [http, refresh, showError]
  );

  return { setTeam };
};
