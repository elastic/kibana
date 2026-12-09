/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import { refreshTeams } from '../../../../investigations/team_provider';
import { readOwnership, type OwnershipView, type RawMetadata } from './ownership_view';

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

/** Test seam: forgets every pending change. */
export const resetPendingOwnership = () => {
  pending.clear();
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

export const useOwnership = (
  conversationId: string,
  conversationMetadata?: RawMetadata
): { view: OwnershipView; metadata: RawMetadata } => {
  const metadata = useOwnershipMetadata(conversationId, conversationMetadata);
  return useMemo(() => ({ view: readOwnership(metadata), metadata }), [metadata]);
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
      }: { teamsChanged?: boolean; errorTitle?: string } = {}
    ) => {
      setPending(conversationId, patch);
      setIsBusy(true);
      try {
        await send();
        if (teamsChanged) {
          refreshTeams();
        }
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: investigationQueryKeys.detail(conversationId),
          }),
          refetchConversation?.(),
        ]);
      } catch (e) {
        notifications.toasts.addDanger({
          title: errorTitle,
          text: (e as { body?: { message?: string } })?.body?.message,
        });
      } finally {
        setPending(conversationId, undefined);
        setIsBusy(false);
      }
    },
    [conversationId, notifications, queryClient, refetchConversation]
  );
  return { run, isBusy };
};
