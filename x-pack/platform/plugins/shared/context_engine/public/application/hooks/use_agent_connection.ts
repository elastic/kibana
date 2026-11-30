/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQueryClient } from '@kbn/react-query';
import { useEffect, useState } from 'react';
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { contextEngineQueryKeys } from './query_keys';
import { useMemoryCount } from './use_memory_count';
import { PROGRESS_RETRY } from './use_setup_wizard_progress';

export const AGENT_CONNECTION_POLL_INTERVAL_MS = 5000;

/**
 * - `off`: memory is off or the AI index is managed, so no agent can connect here.
 * - `loading`: the memory count is not loaded yet.
 * - `unknown`: the memory count failed to load.
 * - `not_connected`: no agent saved a memory yet.
 * - `connected`: an agent saved a memory.
 */
export type AgentConnectionStatus = 'off' | 'loading' | 'unknown' | 'not_connected' | 'connected';

export interface UseAgentConnectionResult {
  status: AgentConnectionStatus;
  /** Connected while this page was open, so the page shows the moment it happened. */
  isNewlyConnected: boolean;
}

/**
 * Whether a coding agent is connected to an AI index: its first memory shows it is. While `poll`
 * is on and no agent is connected, the memory count loads again every few seconds.
 */
export const useAgentConnection = ({
  aiIndexId,
  aiIndex,
  isMemoryEnabled,
  poll,
}: {
  /** From the URL, so the count loads together with the AI index instead of after it. */
  aiIndexId: string;
  aiIndex: GetAiIndexResponse | undefined;
  isMemoryEnabled: boolean;
  poll: boolean;
}): UseAgentConnectionResult => {
  const isOff = !isMemoryEnabled || aiIndex?.managed === true;
  // The same requests as the setup wizard's progress, so they take its short retry. The first
  // caller's options win, and the wizard waits for this count before it shows.
  const { memoryCount, isLoading, isError, refetch } = useMemoryCount(aiIndexId, {
    enabled: !isOff,
    retry: PROGRESS_RETRY,
  });

  // The AI index that was seen without an agent. Kept per AI index, so another one starts fresh.
  const [notConnectedAiIndexId, setNotConnectedAiIndexId] = useState<string>();
  const wasNotConnected = aiIndex !== undefined && notConnectedAiIndexId === aiIndex.id;

  const status = ((): AgentConnectionStatus => {
    if (isOff) {
      return 'off';
    }
    if (isError) {
      // A failed check keeps what an earlier one found, so one network error doesn't reset the
      // panel while it waits.
      if (memoryCount > 0) {
        return 'connected';
      }
      return wasNotConnected ? 'not_connected' : 'unknown';
    }
    if (aiIndex === undefined || isLoading) {
      return 'loading';
    }
    return memoryCount > 0 ? 'connected' : 'not_connected';
  })();

  if (status === 'not_connected' && aiIndex && !wasNotConnected) {
    setNotConnectedAiIndexId(aiIndex.id);
  }

  // Also after a failed check, so one network error doesn't stop the wait for good.
  const shouldPoll = poll && !isOff && aiIndex !== undefined && !isLoading && memoryCount === 0;
  useEffect(() => {
    if (!shouldPoll) {
      return;
    }
    const interval = setInterval(() => {
      // A hidden tab doesn't need to know yet. The next check after it shows again catches up.
      if (document.visibilityState === 'visible') {
        refetch();
      }
    }, AGENT_CONNECTION_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [shouldPoll, refetch]);

  const isNewlyConnected = status === 'connected' && wasNotConnected;

  // The new memory is a knowledge document too, so the page's counts and lists load again.
  const queryClient = useQueryClient();
  const newlyConnectedAiIndexId = isNewlyConnected ? aiIndex?.id : undefined;
  useEffect(() => {
    if (newlyConnectedAiIndexId === undefined) {
      return;
    }
    queryClient.invalidateQueries({
      queryKey: contextEngineQueryKeys.aiIndex.listKiPrefix(newlyConnectedAiIndexId),
    });
  }, [newlyConnectedAiIndexId, queryClient]);

  return { status, isNewlyConnected };
};
