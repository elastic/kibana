/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReplayCacheResult } from '@kbn/data-plugin/public';
import type { AbsoluteTimeRange } from '@kbn/es-query';

export type InitialSearchSession =
  | { type: 'restore'; sessionId: string }
  | { type: 'start' }
  | { type: 'replay'; sessionId: string; timeRange: AbsoluteTimeRange; lastFetched: string }
  | {
      type: 'replayEditorSession';
      sessionId: string;
      timeRange: AbsoluteTimeRange;
      lastFetched: string;
    }
  | { type: 'registerEditorSession'; sessionId: string }
  | { type: 'unregisterEditorSession'; sessionId: string }
  | { type: 'keepEditorSession'; sessionId: string };

/** Decides which session the dashboard loads with, without side effects. */
export const getInitialSearchSession = ({
  sessionIdToRestore,
  continuedSessionId,
  isRestore,
  skipReplay,
  isNewDraft,
  getReplay,
  isStoredSession,
}: {
  sessionIdToRestore?: string;
  continuedSessionId?: string;
  isRestore: () => boolean;
  skipReplay: boolean;
  isNewDraft: () => boolean;
  getReplay: () => ReplayCacheResult;
  isStoredSession: (sessionId: string) => boolean;
}): InitialSearchSession => {
  if (sessionIdToRestore) {
    return { type: 'restore', sessionId: sessionIdToRestore };
  }

  if (skipReplay && !continuedSessionId) {
    return { type: 'start' };
  }

  const replay: ReplayCacheResult = isNewDraft() ? { hit: false } : getReplay();

  if (continuedSessionId) {
    if (isRestore()) {
      return { type: 'unregisterEditorSession', sessionId: continuedSessionId };
    }
    if (replay.hit && replay.sessionId === continuedSessionId) {
      return {
        type: 'replayEditorSession',
        sessionId: continuedSessionId,
        timeRange: replay.timeRange,
        lastFetched: replay.lastFetched,
      };
    }
    if (replay.hit) {
      return { type: 'registerEditorSession', sessionId: continuedSessionId };
    }

    return { type: 'keepEditorSession', sessionId: continuedSessionId };
  }

  // Continuing a session sent to background would add new searches to it.
  if (replay.hit && !isStoredSession(replay.sessionId)) {
    return {
      type: 'replay',
      sessionId: replay.sessionId,
      timeRange: replay.timeRange,
      lastFetched: replay.lastFetched,
    };
  }

  return { type: 'start' };
};
