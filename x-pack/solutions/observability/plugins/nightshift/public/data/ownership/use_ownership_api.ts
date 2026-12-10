/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { ServiceKind } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { getFormattedError } from '../../common/errors';

/**
 * Teams and services through `/internal/ownership/*`, the same routes scripts and GitOps call.
 * Every write refreshes these lists, the older team list the rest of the app reads, and the investigations (an accepted owner can change who they go to).
 */

const keys = {
  all: ['nightshift.ownership'] as const,
  teams: ['nightshift.ownership', 'api', 'teams'] as const,
  team: (id: string) => ['nightshift.ownership', 'api', 'team', id] as const,
  services: ['nightshift.ownership', 'api', 'services'] as const,
  service: (id: string) => ['nightshift.ownership', 'api', 'service', id] as const,
};

const changeListeners = new Set<() => void>();

/** Listens for any team or service write; the investigation views use it to read teams again. */
export const subscribeToOwnershipChanges = (listener: () => void) => {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
};

/** Tells every listener the records changed (a write here, or a confirm from an investigation). */
export const announceOwnershipChange = () => changeListeners.forEach((listener) => listener());

const INVESTIGATIONS_KEY = ['nightshift.investigations'] as const;
const AGENTIC_INVESTIGATIONS_KEY = ['agenticInvestigations', 'investigations'] as const;

/** Undefined when the plugin is not installed; the queries below stay disabled. */
const useClient = () => useKibana().services.nightshiftInvestigations?.investigationsClient;

export const useOwnershipTeams = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const client = useClient();
  return useQuery({
    queryKey: keys.teams,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/ownership/teams', { signal: signal ?? null }),
    enabled: enabled && client !== undefined,
  });
};

export const useOwnershipTeam = (id: string) => {
  const client = useClient();
  return useQuery({
    queryKey: keys.team(id),
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/ownership/teams/{id}', {
        signal: signal ?? null,
        params: { path: { id } },
      }),
    enabled: client !== undefined && id.length > 0,
    retry: false,
  });
};

export const useOwnershipServices = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const client = useClient();
  return useQuery({
    queryKey: keys.services,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/ownership/services', { signal: signal ?? null }),
    enabled: enabled && client !== undefined,
  });
};

export const useOwnershipService = (id: string | undefined) => {
  const client = useClient();
  return useQuery({
    queryKey: keys.service(id ?? ''),
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/ownership/services/{id}', {
        signal: signal ?? null,
        params: { path: { id: id! } },
      }),
    enabled: client !== undefined && Boolean(id),
    retry: false,
  });
};

export interface TeamWrite {
  name?: string;
  aliases?: string[];
  slack_channel?: string;
  email?: string;
  pagerduty?: string;
  fallback_team?: string;
}

export interface ServiceWrite {
  kind?: ServiceKind;
  telemetry_names?: string[];
  /** The owning team's id. */
  team?: string;
}

/** A decision on a suggestion: the whole record, one owner, or one suggested field value. */
export interface Decision {
  id: string;
  team?: string;
  suggestion_id?: string;
}

/** An answer to a "Same as?": `otherId` is (or is not) the same record as `id`. */
export interface SameAsDecision {
  kind: 'teams' | 'services';
  id: string;
  otherId: string;
}

/** Every write, with one error toast and a refresh of everything that shows teams or services. */
export const useOwnershipApiActions = () => {
  const client = useClient();
  const queryClient = useQueryClient();
  const { toasts } = useKibana().services.notifications;

  const useWrite = <T, R>(write: (c: NonNullable<typeof client>, input: T) => Promise<R>) =>
    useMutation({
      mutationFn: (input: T) => write(client!, input),
      onSuccess: () => {
        // The team chips on an open investigation read their state from a cache of their own.
        announceOwnershipChange();
        return Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.all }),
          // An accepted owner changes who open investigations belong to (the server re-applies it).
          queryClient.invalidateQueries({ queryKey: INVESTIGATIONS_KEY }),
          queryClient.invalidateQueries({ queryKey: AGENTIC_INVESTIGATIONS_KEY }),
          // The routing read of each open investigation sits beside the list, under this key.
          queryClient.invalidateQueries({ queryKey: ['agenticInvestigations'] }),
        ]);
      },
      onError: (error) =>
        toasts.addDanger({
          title: i18n.translate('xpack.nightshift.ownershipApi.writeFailed', {
            defaultMessage: 'Could not save the change',
          }),
          text: getFormattedError(error).message,
        }),
    });

  return {
    createTeam: useWrite((c, body: TeamWrite & { name: string }) =>
      c.fetch('POST /internal/ownership/teams', { signal: null, params: { body } })
    ),
    patchTeam: useWrite((c, { id, body }: { id: string; body: TeamWrite }) =>
      c.fetch('PATCH /internal/ownership/teams/{id}', {
        signal: null,
        params: { path: { id }, body },
      })
    ),
    acceptTeam: useWrite((c, { id, suggestion_id }: Decision) =>
      c.fetch('POST /internal/ownership/teams/{id}/_accept', {
        signal: null,
        params: { path: { id }, body: suggestion_id ? { suggestion_id } : {} },
      })
    ),
    dismissTeam: useWrite((c, { id, suggestion_id }: Decision) =>
      c.fetch('POST /internal/ownership/teams/{id}/_dismiss', {
        signal: null,
        params: { path: { id }, body: suggestion_id ? { suggestion_id } : {} },
      })
    ),
    /** A name seen in the data becomes a (suggested) record. Safe to repeat: it makes one. */
    recordSeenService: useWrite((c, body: { name: string; evidence: string; source: string }) =>
      c.fetch('POST /internal/ownership/observations', {
        signal: null,
        params: { body: { entity: 'service', ...body } },
      })
    ),
    /** A team the wiki wrote about becomes a (suggested) record. Safe to repeat: it makes one. */
    recordSeenTeam: useWrite((c, body: { name: string; evidence: string; source: string }) =>
      c.fetch('POST /internal/ownership/observations', {
        signal: null,
        params: { body: { entity: 'team', ...body } },
      })
    ),
    createService: useWrite((c, body: ServiceWrite & { name: string }) =>
      c.fetch('POST /internal/ownership/services', { signal: null, params: { body } })
    ),
    patchService: useWrite((c, { id, body }: { id: string; body: ServiceWrite }) =>
      c.fetch('PATCH /internal/ownership/services/{id}', {
        signal: null,
        params: { path: { id }, body },
      })
    ),
    acceptService: useWrite((c, { id, team, suggestion_id }: Decision) =>
      c.fetch('POST /internal/ownership/services/{id}/_accept', {
        signal: null,
        params: {
          path: { id },
          body: { ...(team ? { team } : {}), ...(suggestion_id ? { suggestion_id } : {}) },
        },
      })
    ),
    /** Links the two records into one; says which was kept. */
    acceptSameAs: useWrite((c, { kind, id, otherId }: SameAsDecision) =>
      c.fetch('POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_accept', {
        signal: null,
        params: { path: { kind, id, other_id: otherId } },
      })
    ),
    /** "Not the same": never suggested again. */
    dismissSameAs: useWrite((c, { kind, id, otherId }: SameAsDecision) =>
      c.fetch('POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_dismiss', {
        signal: null,
        params: { path: { kind, id, other_id: otherId } },
      })
    ),
    dismissService: useWrite((c, { id, team, suggestion_id }: Decision) =>
      c.fetch('POST /internal/ownership/services/{id}/_dismiss', {
        signal: null,
        params: {
          path: { id },
          body: { ...(team ? { team } : {}), ...(suggestion_id ? { suggestion_id } : {}) },
        },
      })
    ),
  };
};
