/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReplayCacheResult } from '@kbn/data-plugin/public';
import { getInitialSearchSession } from './get_initial_search_session';

const replay: ReplayCacheResult = {
  hit: true,
  sessionId: 'cached-session',
  timeRange: { from: '2026-11-01T11:45:00.000Z', to: '2026-11-01T12:00:00.000Z', mode: 'absolute' },
  lastFetched: '2026-11-01T12:00:00.000Z',
};

const decide = (overrides: Partial<Parameters<typeof getInitialSearchSession>[0]> = {}) =>
  getInitialSearchSession({
    isRestore: () => false,
    skipReplay: false,
    isNewDraft: () => false,
    getReplay: () => replay,
    isStoredSession: () => false,
    ...overrides,
  });

describe('getInitialSearchSession', () => {
  test('restores a background session ahead of everything else', () => {
    expect(decide({ sessionIdToRestore: 'background-session', continuedSessionId: 'x' })).toEqual({
      type: 'restore',
      sessionId: 'background-session',
    });
  });

  test('starts a session when there is nothing to replay', () => {
    expect(decide({ getReplay: () => ({ hit: false }) })).toEqual({ type: 'start' });
  });

  test('starts a session for a new draft or when navigation skips replay', () => {
    expect(decide({ isNewDraft: () => true })).toEqual({ type: 'start' });
    expect(decide({ skipReplay: true })).toEqual({ type: 'start' });
  });

  test('replays the cached session with its cached time range', () => {
    expect(decide()).toEqual({
      type: 'replay',
      sessionId: 'cached-session',
      timeRange: replay.hit && replay.timeRange,
      lastFetched: '2026-11-01T12:00:00.000Z',
    });
  });

  test('starts a session instead of continuing one sent to background', () => {
    expect(decide({ isStoredSession: () => true })).toEqual({ type: 'start' });
  });

  describe('with an editor session', () => {
    test('replays the editor session with the cached time range when it is the cached session', () => {
      expect(decide({ continuedSessionId: 'cached-session' })).toEqual({
        type: 'replayEditorSession',
        sessionId: 'cached-session',
        timeRange: replay.hit && replay.timeRange,
        lastFetched: '2026-11-01T12:00:00.000Z',
      });
    });

    test('registers the editor session when another session is cached', () => {
      expect(decide({ continuedSessionId: 'editor-session' })).toEqual({
        type: 'registerEditorSession',
        sessionId: 'editor-session',
      });
    });

    test('keeps the editor session when nothing is cached', () => {
      expect(
        decide({ continuedSessionId: 'editor-session', getReplay: () => ({ hit: false }) })
      ).toEqual({ type: 'keepEditorSession', sessionId: 'editor-session' });
    });

    test('unregisters a restored editor session', () => {
      expect(decide({ continuedSessionId: 'editor-session', isRestore: () => true })).toEqual({
        type: 'unregisterEditorSession',
        sessionId: 'editor-session',
      });
    });
  });
});
