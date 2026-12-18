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
import { useCreateThread } from '../../hooks/threads/use_create_thread';
import {
  useConversation,
  useConversationReadOnly,
  useHasPersistedConversation,
} from '../../hooks/use_conversation';
import { useIsThread } from '../../hooks/threads/use_thread';
import { useIsThreadsEnabled } from '../../hooks/threads/use_is_threads_enabled';
import { useToasts } from '../../hooks/use_toasts';

const errorTitle = i18n.translate('xpack.agentBuilder.openThread.errorTitle', {
  defaultMessage: 'Could not start a new thread',
});

export interface OpenThreadState {
  openThread: (cutEventId: string) => void;
  canStartThreadAt: (eventId: string) => boolean;
  isPending: boolean;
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

  const canCreateThread = isThreadsEnabled && hasPersistedConversation && !isThread && !isReadOnly;

  const events = conversation?.events;
  const threadCutEventIds = useMemo(() => {
    if (!canCreateThread || !events) {
      return new Set<string>();
    }
    return new Set(events.filter(canStartThreadAt).map(({ id }) => id));
  }, [canCreateThread, events]);
  const canStartAt = useCallback(
    (eventId: string) => threadCutEventIds.has(eventId),
    [threadCutEventIds]
  );

  const openThread = useCallback(
    (cutEventId: string) => {
      mutate(
        { cutEventId, entryPoint: 'message' },
        {
          onError: (error) => {
            addErrorToast({ title: errorTitle, text: formatAgentBuilderErrorMessage(error) });
          },
        }
      );
    },
    [mutate, addErrorToast]
  );

  const pendingCutEventId = isLoading ? variables?.cutEventId : undefined;

  const value = useMemo<OpenThreadState | undefined>(
    () =>
      canCreateThread
        ? { openThread, canStartThreadAt: canStartAt, isPending: isLoading, pendingCutEventId }
        : undefined,
    [canCreateThread, openThread, canStartAt, isLoading, pendingCutEventId]
  );

  return <OpenThreadContext.Provider value={value}>{children}</OpenThreadContext.Provider>;
};

export const useOpenThread = (): OpenThreadState | undefined => useContext(OpenThreadContext);
