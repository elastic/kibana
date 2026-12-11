/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PlayerPhase } from '../model/player_state';
import type { ReplayRecording } from '../types';
import { noticeForPhase, promptForPhase } from './phase_prompts';

const available: ReplayRecording = { status: 'available', loadEvents: jest.fn() };
const handlers = { onRetry: jest.fn(), onContinue: jest.fn() };
const ready = (loading: Extract<PlayerPhase, { kind: 'ready' }>['loading']): PlayerPhase => ({
  kind: 'ready',
  playback: 'paused',
  loading,
});

describe('promptForPhase', () => {
  it('shows a prompt for every phase that has nothing to play', () => {
    expect(promptForPhase({ kind: 'loading' }, available, jest.fn())).toEqual({ kind: 'loading' });
    expect(promptForPhase({ kind: 'incomplete', playableCount: 1 }, available, jest.fn())).toEqual({
      kind: 'incomplete',
    });
  });

  it('carries the host action of an unavailable recording', () => {
    const action = 'action';
    expect(
      promptForPhase(
        { kind: 'unavailable', reason: 'noRecording' },
        { status: 'unavailable', reason: 'noRecording', action },
        jest.fn()
      )
    ).toEqual({ kind: 'unavailable', reason: 'noRecording', action });
  });

  it('offers the retry when the first page failed', () => {
    const onRetry = jest.fn();
    const error = new Error('boom');

    expect(promptForPhase({ kind: 'failed', error }, available, onRetry)).toEqual({
      kind: 'failed',
      error,
      onRetry,
    });
  });

  it('shows nothing while a recording is playable', () => {
    expect(promptForPhase(ready('complete'), available, jest.fn())).toBeUndefined();
  });
});

describe('noticeForPhase', () => {
  it.each([
    ['failed', { kind: 'failed', onRetry: handlers.onRetry }],
    ['truncated', { kind: 'truncated' }],
    ['awaitingContinue', { kind: 'awaitingContinue', onContinue: handlers.onContinue }],
  ] as const)('maps %s loading to its notice', (loading, expected) => {
    expect(noticeForPhase(ready(loading), handlers)).toEqual(expected);
  });

  it.each(['more', 'complete'] as const)('says nothing while loading is %s', (loading) => {
    expect(noticeForPhase(ready(loading), handlers)).toBeUndefined();
  });

  it('says nothing before the recording is playable', () => {
    expect(noticeForPhase({ kind: 'loading' }, handlers)).toBeUndefined();
  });
});
