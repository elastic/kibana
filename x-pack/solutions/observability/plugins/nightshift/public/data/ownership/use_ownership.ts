/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { getFormattedError } from '../../common/errors';

const ownershipKeys = { teams: ['nightshift.ownership', 'teams'] as const };

/** Undefined when the plugin is not installed; the queries below stay disabled. */
const useOwnershipClient = () =>
  useKibana().services.nightshiftInvestigations?.investigationsClient;

export const useTeams = () => {
  const client = useOwnershipClient();
  return useQuery({
    queryKey: ownershipKeys.teams,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/nightshift/ownership/teams', { signal: signal ?? null }),
    enabled: client !== undefined,
  });
};

export interface TeamUpdate {
  name?: string;
  aliases?: string[];
  reached_via?: string;
  destinations?: { slack_channel?: string; pagerduty_routing_key?: string };
  status?: 'suggested' | 'confirmed';
}

/** Every ownership change, with one error toast and a refresh of the team list. */
export const useOwnershipActions = () => {
  const client = useOwnershipClient();
  const queryClient = useQueryClient();
  const { toasts } = useKibana().services.notifications;

  const run = <T>(write: (c: NonNullable<typeof client>, input: T) => Promise<Team | unknown>) =>
    useMutation({
      mutationFn: (input: T) => write(client!, input),
      // Refetch right away so the screen shows what was saved.
      onSuccess: () => queryClient.refetchQueries({ queryKey: ownershipKeys.teams }),
      onError: (error) =>
        toasts.addDanger({
          title: i18n.translate('xpack.nightshift.ownership.updateFailed', {
            defaultMessage: 'Could not save the change',
          }),
          text: getFormattedError(error).message,
        }),
    });

  return {
    updateTeam: run<{ slug: string; body: TeamUpdate }>((c, { slug, body }) =>
      c.fetch('PUT /internal/nightshift/ownership/teams/{slug}', {
        signal: null,
        params: { path: { slug }, body },
      })
    ),
    setServiceOwner: run<{ service: string; team: string }>((c, { service, team }) =>
      c.fetch('PUT /internal/nightshift/ownership/services/{service}/owner', {
        signal: null,
        params: { path: { service }, body: { team, status: 'confirmed' } },
      })
    ),
    confirmService: run<{ team: string; service: string }>((c, { team, service }) =>
      c.fetch('POST /internal/nightshift/ownership/teams/{slug}/services/{service}/_confirm', {
        signal: null,
        params: { path: { slug: team, service } },
      })
    ),
    removeService: run<{ team: string; service: string }>((c, { team, service }) =>
      c.fetch('DELETE /internal/nightshift/ownership/teams/{slug}/services/{service}', {
        signal: null,
        params: { path: { slug: team, service } },
      })
    ),
  };
};
