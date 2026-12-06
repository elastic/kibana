/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';

export const SETUP_POLL_INTERVAL_MS = 5000;

interface UseSetupPollParams {
  /** Polls only while this is on, e.g. while the Overview is open. */
  isActive: boolean;
  /** No agent saved a memory yet. */
  isWaitingForAgent: boolean;
  refetchAgentConnection: () => void;
  /** The AI index has no knowledge documents yet. */
  isWaitingForDocuments: boolean;
  refetchDocumentCount: () => void;
}

/**
 * While an AI index is still being set up, loads again every few seconds what is still missing:
 * whether an agent saved a memory, and the knowledge document count. Something outside the page writes them
 * (a coding agent, a source's automation), so nothing else tells the page.
 */
export const useSetupPoll = ({
  isActive,
  isWaitingForAgent,
  refetchAgentConnection,
  isWaitingForDocuments,
  refetchDocumentCount,
}: UseSetupPollParams): void => {
  const shouldPoll = isActive && (isWaitingForAgent || isWaitingForDocuments);
  useEffect(() => {
    if (!shouldPoll) {
      return;
    }
    const interval = setInterval(() => {
      // A hidden tab doesn't need to know yet. The next check after it shows again catches up.
      if (document.visibilityState !== 'visible') {
        return;
      }
      if (isWaitingForAgent) {
        refetchAgentConnection();
      }
      if (isWaitingForDocuments) {
        refetchDocumentCount();
      }
    }, SETUP_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [
    shouldPoll,
    isWaitingForAgent,
    isWaitingForDocuments,
    refetchAgentConnection,
    refetchDocumentCount,
  ]);
};
