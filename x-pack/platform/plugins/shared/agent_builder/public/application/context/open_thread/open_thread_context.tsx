/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { formatAgentBuilderErrorMessage } from '@kbn/agent-builder-browser';
import { canStartThreadAt } from '@kbn/agent-builder-common';
import { useCreateThread } from '../../hooks/use_create_thread';
import {
  useConversation,
  useConversationReadOnly,
  useHasPersistedConversation,
  useIsThread,
} from '../../hooks/use_conversation';
import { useIsThreadsEnabled } from '../../hooks/use_is_threads_enabled';
import { useToasts } from '../../hooks/use_toasts';

const errorTitle = i18n.translate('xpack.agentBuilder.openThread.errorTitle', {
  defaultMessage: 'Could not start a new thread',
});

/** Where a new thread starts in the current conversation. */
export interface ThreadCut {
  /** An `execution_terminated` id cuts just after that agent response. */
  cutEventId: string;
}

export interface OpenThreadState {
  openThread: (cut: ThreadCut) => void;
  /** Whether the server accepts a thread cut at this saved event. */
  canStartThreadAt: (eventId: string) => boolean;
  /** True while a thread is being created, whichever cut it starts from. */
  isPending: boolean;
  /** The cut of the thread being created, while it is. */
  pendingCutEventId?: string;
}

const OpenThreadContext = createContext<OpenThreadState | undefined>(undefined);

export const OpenThreadProvider = ({ children }: { children: React.ReactNode }) => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const hasPersistedConversation = useHasPersistedConversation();
  const isThread = useIsThread();
  const { isReadOnly } = useConversationReadOnly();
  const { conversation } = useConversation();
  const { addErrorToast } = useToasts();
  const { mutate, isLoading, variables } = useCreateThread();

  const canOpenThread = isThreadsEnabled && hasPersistedConversation && !isThread && !isReadOnly;

  const events = conversation?.events;
  const threadCutEventIds = useMemo(() => {
    if (!canOpenThread || !events) {
      return new Set<string>();
    }
    return new Set(events.filter(canStartThreadAt).map(({ id }) => id));
  }, [canOpenThread, events]);
  const canStartAt = useCallback(
    (eventId: string) => threadCutEventIds.has(eventId),
    [threadCutEventIds]
  );

  const openThread = useCallback(
    (cut: ThreadCut) => {
      mutate(cut, {
        onError: (error) => {
          addErrorToast({ title: errorTitle, text: formatAgentBuilderErrorMessage(error) });
        },
      });
    },
    [mutate, addErrorToast]
  );

  const pendingCutEventId = isLoading ? variables?.cutEventId : undefined;

  const value = useMemo<OpenThreadState | undefined>(
    () =>
      canOpenThread
        ? { openThread, canStartThreadAt: canStartAt, isPending: isLoading, pendingCutEventId }
        : undefined,
    [canOpenThread, openThread, canStartAt, isLoading, pendingCutEventId]
  );

  return <OpenThreadContext.Provider value={value}>{children}</OpenThreadContext.Provider>;
};

export const useOpenThread = (): OpenThreadState | undefined => useContext(OpenThreadContext);
