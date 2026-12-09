/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PlayerPhase } from '../model/player_state';
import type { ReplayRecording } from '../types';
import type { LoadingNotice, StagePrompt } from './state_prompt';

/**
 * Ends a switch over a union. A case that is not handled leaves a value that is not `never`, so the
 * call fails to compile; at runtime an unknown value shows nothing.
 */
const showNothing = (_unhandled: never): undefined => undefined;

/** What replaces the stage when there is nothing to play, if anything does. */
export const promptForPhase = (
  phase: PlayerPhase,
  recording: ReplayRecording,
  onRetry: () => void
): StagePrompt | undefined => {
  switch (phase.kind) {
    case 'loading':
      return { kind: 'loading' };
    case 'unavailable':
      return {
        kind: 'unavailable',
        reason: phase.reason,
        action: recording.status === 'unavailable' ? recording.action : undefined,
      };
    case 'incomplete':
      return { kind: 'incomplete' };
    case 'failed':
      return { kind: 'failed', error: phase.error, onRetry };
    case 'ready':
      return undefined;
    default:
      return showNothing(phase);
  }
};

/** What is said above a playable recording when loading did not go as planned, if anything. */
export const noticeForPhase = (
  phase: PlayerPhase,
  handlers: { onRetry: () => void; onContinue: () => void }
): LoadingNotice | undefined => {
  if (phase.kind !== 'ready') {
    return undefined;
  }
  switch (phase.loading) {
    case 'failed':
      return { kind: 'failed', onRetry: handlers.onRetry };
    case 'truncated':
      return { kind: 'truncated' };
    case 'awaitingContinue':
      return { kind: 'awaitingContinue', onContinue: handlers.onContinue };
    case 'more':
    case 'complete':
      return undefined;
    default:
      return showNothing(phase.loading);
  }
};
