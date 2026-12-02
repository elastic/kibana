/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { useCanWriteContextEngine } from './use_can_write_context_engine';
import { useSessionMemoryExists } from './use_session_memory_exists';
import { PROGRESS_RETRY } from './use_setup_wizard_progress';

/**
 * - `off`: memory is off, the AI index is managed, or the user can't write, so no agent can
 *   connect here.
 * - `loading`: the memory check is not loaded yet.
 * - `unknown`: the memory check failed.
 * - `not_connected`: the user's agent saved no memory for this AI index yet.
 * - `connected`: the user's agent saved a memory for this AI index.
 */
export type AgentConnectionStatus = 'off' | 'loading' | 'unknown' | 'not_connected' | 'connected';

export interface UseAgentConnectionResult {
  status: AgentConnectionStatus;
  /** Connected while this page was open, so the page shows the moment it happened. */
  isNewlyConnected: boolean;
  /** Checks for a memory again. */
  refetch: () => void;
}

/** Whether the user's coding agent is connected to an AI index: its first memory shows it is. */
export const useAgentConnection = ({
  aiIndexId,
  aiIndex,
  isMemoryEnabled,
}: {
  /** From the URL, so the check loads together with the AI index instead of after it. */
  aiIndexId: string;
  aiIndex: GetAiIndexResponse | undefined;
  isMemoryEnabled: boolean;
}): UseAgentConnectionResult => {
  const canWrite = useCanWriteContextEngine();
  const isOff = !isMemoryEnabled || !canWrite || aiIndex?.managed === true;
  // Short retry: the setup wizard reads this check too and waits for it before it shows.
  const { exists, isLoading, isError, refetch } = useSessionMemoryExists(aiIndexId, {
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
      if (exists) {
        return 'connected';
      }
      return wasNotConnected ? 'not_connected' : 'unknown';
    }
    if (aiIndex === undefined || isLoading) {
      return 'loading';
    }
    return exists ? 'connected' : 'not_connected';
  })();

  if (status === 'not_connected' && aiIndex && !wasNotConnected) {
    setNotConnectedAiIndexId(aiIndex.id);
  }

  const isNewlyConnected = status === 'connected' && wasNotConnected;

  return { status, isNewlyConnected, refetch };
};
