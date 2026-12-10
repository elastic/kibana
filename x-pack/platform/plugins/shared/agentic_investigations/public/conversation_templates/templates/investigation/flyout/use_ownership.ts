/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import { getTeamProvider, refreshTeams } from '../../../../investigations/team_provider';
import {
  readOwnership,
  withLiveRouting,
  type OwnershipView,
  type RawMetadata,
} from './ownership_view';

const routingQueryKey = (conversationId: string) =>
  ['agenticInvestigations', 'routing', conversationId] as const;

/**
 * Changes a person made that the server has not answered yet, per investigation. Shared by the
 * header and the Overview tab, which render in different trees, so both answer at once.
 */
const pending = new Map<string, RawMetadata>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const setPending = (conversationId: string, patch: RawMetadata | undefined) => {
  if (patch) {
    pending.set(conversationId, { ...pending.get(conversationId), ...patch });
  } else {
    pending.delete(conversationId);
  }
  emit();
};

/**
 * Changes sent and not yet answered, per investigation. Picking two teams one after another sends
 * two writes that each read the investigation and write it back, so they go one at a time, and
 * the shown result is only dropped once the last of them has landed.
 */
const sending = new Map<string, { count: number; tail: Promise<unknown> }>();

/** Test seam: forgets every pending change. */
export const resetPendingOwnership = () => {
  pending.clear();
  sending.clear();
  emit();
};

/**
 * The investigation's metadata as it is now: the polled investigation once read (the flyout's
 * title already reads it, so this asks nothing more), the conversation Agent Builder handed the
 * flyout until then, and a person's unanswered change on top.
 */
export const useOwnershipMetadata = (
  conversationId: string,
  conversationMetadata?: RawMetadata
): RawMetadata => {
  const { data } = useInvestigation(conversationId);
  const patch = useSyncExternalStore(subscribe, () => pending.get(conversationId));
  const base = (data?.metadata as RawMetadata | undefined) ?? conversationMetadata;
  return useMemo(() => ({ ...base, ...patch }), [base, patch]);
};

/**
 * The view the header shows. It is the stored one at once; while nobody owns the investigation
 * (no accepted owner link routed it), what the records say now is read in the background and
 * added, so an owner a scan found after the investigation ran is offered with its evidence.
 */
export const useOwnership = (
  conversationId: string,
  conversationMetadata?: RawMetadata
): { view: OwnershipView; metadata: RawMetadata } => {
  const metadata = useOwnershipMetadata(conversationId, conversationMetadata);
  const stored = useMemo(() => readOwnership(metadata), [metadata]);
  const provider = getTeamProvider();
  const isRouted = stored.responsible.some(({ reason }) => reason !== 'fallback');
  const { data: live } = useQuery({
    // The services the run recorded are part of the key: when it finishes and records them, the
    // live read runs again, so the header fills in without a reload.
    queryKey: [
      ...routingQueryKey(conversationId),
      metadata.causal_services,
      metadata.impacted_services,
      metadata.services,
    ],
    queryFn: async () => (await provider!.getRouting!(conversationId)) ?? null,
    enabled: Boolean(provider?.getRouting) && !isRouted,
    staleTime: 15_000,
  });
  const removed = metadata.removed_teams;
  return useMemo(
    () => ({
      view: withLiveRouting(stored, live, Array.isArray(removed) ? (removed as string[]) : []),
      metadata,
    }),
    [stored, live, removed, metadata]
  );
};

const SAVE_ERROR = i18n.translate('xpack.agenticInvestigations.routing.saveError', {
  defaultMessage: 'Could not change who the investigation goes to',
});

/**
 * Runs a change: shows its result at once, sends it, then reads the investigation again. The
 * shown result stays until that read lands, so the header never steps back; a failure undoes it
 * with a toast.
 */
export const useOwnershipChange = (
  conversationId: string,
  refetchConversation?: () => Promise<void>
) => {
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const run = useCallback(
    async (
      patch: RawMetadata,
      send: () => Promise<void>,
      {
        teamsChanged = false,
        errorTitle = SAVE_ERROR,
        sequential = false,
      }: { teamsChanged?: boolean; errorTitle?: string; sequential?: boolean } = {}
    ) => {
      setPending(conversationId, patch);
      setIsBusy(true);
      const queue = sending.get(conversationId) ?? { count: 0, tail: Promise.resolve() };
      queue.count += 1;
      const turn = queue.tail;
      let done!: () => void;
      queue.tail = new Promise<void>((resolve) => {
        done = resolve;
      });
      sending.set(conversationId, queue);
      try {
        if (sequential) {
          await turn;
        }
        await send();
        if (teamsChanged) {
          refreshTeams();
        }
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: investigationQueryKeys.detail(conversationId),
          }),
          queryClient.invalidateQueries({ queryKey: routingQueryKey(conversationId) }),
          refetchConversation?.(),
        ]);
      } catch (e) {
        notifications.toasts.addDanger({
          title: errorTitle,
          text: (e as { body?: { message?: string } })?.body?.message,
        });
      } finally {
        done();
        queue.count -= 1;
        if (queue.count === 0) {
          sending.delete(conversationId);
          setPending(conversationId, undefined);
          setIsBusy(false);
        }
      }
    },
    [conversationId, notifications, queryClient, refetchConversation]
  );
  return { run, isBusy };
};
