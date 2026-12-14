/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { TaskCost, type TaskDefinitionRegistry } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_REQUESTS_TASK_ID,
  MOBILE_REQUESTS_TASK_TYPE,
  MOBILE_SESSIONS_VERSION,
  SESSIONS_INDEX_BASE,
  SESSIONS_TASK_ID,
  SESSIONS_TASK_TYPE,
  SESSIONS_VERSION,
  sessionsSummariesEarliest,
} from '../../../common/sessions';
import { ESQL_DEFAULT_MAX_ROWS } from './esql_max_rows';
import {
  getSessionsIndices,
  oldestSessionsWeek,
  putSessionsIndexTemplate,
  sessionsIndexTemplateExists,
} from './sessions_index';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_CRASH_GROUPS_COMPANION,
  MOBILE_SESSIONS_PLATFORM,
} from './sessions_platforms';
import {
  NO_API_KEY_MESSAGE,
  RECONCILE_INTERVAL_MS,
  RECONCILE_MS,
  apiKeyIdOf,
  reconcilePassOf,
  registerSessionsTask,
  withConfiguredInterval,
  runSessionsTask,
  newerVersionMessage,
  taskCostOf,
  setUpSessionsTask,
  type RunSessionsTaskParams,
  type SessionsTaskState,
} from './sessions_task';
import { reconcileDirtyBuckets, reconcileRecentBuckets } from './reconcile_buckets';
import { INITIAL_WINDOW_MS, summarizeSessions, syncWatermark } from './summarize_sessions';

jest.mock('./sessions_index');
jest.mock('./summarize_sessions');
jest.mock('./reconcile_buckets', () => ({
  ...jest.requireActual('./reconcile_buckets'),
  reconcileDirtyBuckets: jest.fn(),
  reconcileRecentBuckets: jest.fn(),
}));

const NOW = Date.parse('2026-11-10T12:00:00.000Z');
const AT = new Date(NOW).toISOString();
const WEEK_INDEX = `${SESSIONS_INDEX_BASE}-2026.11.09`;
const WEEK_START = '2026-11-09T00:00:00.000Z';
const MINUTE_MS = 60 * 1000;
const minutesAgo = (minutes: number) => new Date(NOW - minutes * MINUTE_MS).toISOString();

/** A task that caught up on its last run, a minute ago. */
const caughtUpState: SessionsTaskState = {
  version: SESSIONS_VERSION,
  checkpoint: minutesAgo(2),
  windowMs: 2 * INITIAL_WINDOW_MS,
  caughtUp: true,
  lastRunAt: minutesAgo(1),
  lastSuccessAt: minutesAgo(1),
  lastError: null,
  apiKeyInvalid: false,
  lastWriteAt: minutesAgo(5),
};

const summarized = {
  from: minutesAgo(2),
  checkpoint: minutesAgo(1),
  windowMs: 4 * INITIAL_WINDOW_MS,
  caughtUp: true,
  sessions: 12,
};

const esError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'security_exception' } },
    headers: {},
    warnings: null,
    meta: {} as never,
  });

describe('runSessionsTask', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let internalClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  const { signal } = new AbortController();

  const run = (state: SessionsTaskState, overrides: Partial<RunSessionsTaskParams> = {}) =>
    runSessionsTask({
      platform: BROWSER_SESSIONS_PLATFORM,
      state,
      esClient,
      apiKeyId: 'key-1',
      internalClient,
      signal,
      logger,
      now: NOW,
      concurrency: 2,
      retention: { enabled: false, periodDays: 30 },
      ...overrides,
    });

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    internalClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    jest.mocked(sessionsIndexTemplateExists).mockResolvedValue(true);
    jest.mocked(getSessionsIndices).mockResolvedValue([WEEK_INDEX]);
    jest.mocked(oldestSessionsWeek).mockReturnValue(Date.parse(WEEK_START));
    jest.mocked(summarizeSessions).mockResolvedValue(summarized);
    jest.mocked(syncWatermark).mockResolvedValue(NOW - MINUTE_MS);
    jest.mocked(reconcileDirtyBuckets).mockImplementation(async ({ state }) => ({
      state,
      probed: true,
      dirtyBuckets: 0,
      rebuiltSessions: 0,
      skippedBuckets: 0,
      finished: true,
    }));
    jest.mocked(reconcileRecentBuckets).mockImplementation(async ({ state }) => ({
      state: { ...state, lastRecentProbeAt: AT },
      probed: true,
      dirtyBuckets: 0,
      rebuiltSessions: 0,
      skippedBuckets: 0,
      finished: true,
    }));
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  describe('without an API key', () => {
    it('reads nothing and keeps the error in the state', async () => {
      expect(await run(caughtUpState, { esClient: undefined })).toEqual({
        state: {
          ...caughtUpState,
          lastRunAt: AT,
          lastError: { message: NO_API_KEY_MESSAGE, at: AT },
        },
      });
      expect(summarizeSessions).not.toHaveBeenCalled();
      expect(putSessionsIndexTemplate).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(NO_API_KEY_MESSAGE));
    });

    it('logs it only once', async () => {
      await run(
        { ...caughtUpState, lastError: { message: NO_API_KEY_MESSAGE, at: minutesAgo(1) } },
        { esClient: undefined }
      );

      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('a state from a newer Kibana', () => {
    const newer = SESSIONS_VERSION + 1;
    const newerState: SessionsTaskState = { ...caughtUpState, version: newer };

    it('leaves that version its index, its template and its checkpoint', async () => {
      const { state } = await run(newerState);

      expect(putSessionsIndexTemplate).not.toHaveBeenCalled();
      expect(summarizeSessions).not.toHaveBeenCalled();
      expect(state).toEqual({
        ...newerState,
        lastRunAt: AT,
        lastError: { message: newerVersionMessage(newer, SESSIONS_VERSION), at: AT },
      });
    });

    it('logs it once, not on every run', async () => {
      const { state } = await run(newerState);
      expect(logger.warn).toHaveBeenCalledWith(newerVersionMessage(newer, SESSIONS_VERSION));

      await run(state);

      expect(logger.warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('the first run, or a new version', () => {
    it.each([
      ['the first run', {}],
      ['a new version', { ...caughtUpState, version: SESSIONS_VERSION - 1 }],
    ])(
      'puts the template, replaces the older versions and starts from the lookback on %s',
      async (_name, state) => {
        const result = await run(state);

        expect(putSessionsIndexTemplate).toHaveBeenCalledWith(
          internalClient,
          BROWSER_SESSIONS_PLATFORM,
          signal
        );
        expect(summarizeSessions).toHaveBeenCalledWith({
          platform: BROWSER_SESSIONS_PLATFORM,
          esClient,
          signal,
          now: NOW,
          checkpoint: null,
          earliest: null,
          windowMs: INITIAL_WINDOW_MS,
          budgetMs: 45_000,
          timeLimitMs: 240_000,
          concurrency: 2,
          logger,
          maxRows: ESQL_DEFAULT_MAX_ROWS,
          // Nothing is listed until a first session is written, so it reaches the newest events.
          reachNow: true,
        });
        expect(result.state).toEqual(expect.objectContaining({ version: SESSIONS_VERSION }));
      }
    );

    it('is not caught up until a run of the new version is', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue({ ...summarized, caughtUp: false });

      const { state } = await run({ ...caughtUpState, version: SESSIONS_VERSION - 1 });

      expect(state.caughtUp).toBe(false);
    });
  });

  describe('a run of the current version', () => {
    it('carries on from the checkpoint with the last window size', async () => {
      const result = await run(caughtUpState);

      expect(putSessionsIndexTemplate).not.toHaveBeenCalled();
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          checkpoint: caughtUpState.checkpoint,
          windowMs: caughtUpState.windowMs,
        })
      );
      expect(result).toEqual({
        state: {
          version: SESSIONS_VERSION,
          checkpoint: summarized.checkpoint,
          windowMs: summarized.windowMs,
          caughtUp: true,
          lastRunAt: AT,
          lastSuccessAt: AT,
          lastError: null,
          apiKeyInvalid: false,
          failedApiKeyId: null,
          lastWriteAt: AT,
          bucketCounts: {},
          bucketTrackedFrom: null,
          lastReconcileProbeAt: null,
          lastRecentProbeAt: null,
          lastRunMs: expect.any(Number),
          slowRuns: false,
          summariesFrom: WEEK_START,
          summarizedFrom: null,
        },
      });
    });

    // A single week going missing is retention doing its job; all of them going is data loss.
    it('rebuilds from the lookback when every index was deleted', async () => {
      jest.mocked(sessionsIndexTemplateExists).mockResolvedValue(false);
      jest.mocked(getSessionsIndices).mockResolvedValue([]);
      jest.mocked(oldestSessionsWeek).mockReturnValue(null);
      jest.mocked(summarizeSessions).mockResolvedValue({ ...summarized, caughtUp: false });

      const { state } = await run({ ...caughtUpState, summariesFrom: WEEK_START });

      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({ checkpoint: null, windowMs: INITIAL_WINDOW_MS })
      );
      expect(state.caughtUp).toBe(false);
      // The template goes back first, or the next week's index would get dynamic mappings.
      expect(putSessionsIndexTemplate).toHaveBeenCalledWith(
        internalClient,
        BROWSER_SESSIONS_PLATFORM,
        signal
      );
    });

    // Elasticsearch creates a week on the first write to it, so a platform nobody sends sessions
    // for never has one: taking that for data loss rebuilt it from the lookback on every run.
    it('carries on when a platform has no week because it has no sessions', async () => {
      jest.mocked(getSessionsIndices).mockResolvedValue([]);
      jest.mocked(oldestSessionsWeek).mockReturnValue(null);

      await run({ ...caughtUpState, summariesFrom: null });

      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({ checkpoint: caughtUpState.checkpoint })
      );
    });

    describe('with companions', () => {
      const mobileState: SessionsTaskState = { ...caughtUpState, version: MOBILE_SESSIONS_VERSION };
      const runMobile = (state: SessionsTaskState) =>
        run(state, { platform: MOBILE_SESSIONS_PLATFORM });

      // Retention empties the crash groups of an app that stopped crashing, while its sessions stay.
      it('leaves a companion’s weeks out of whether summaries went missing', async () => {
        jest
          .mocked(oldestSessionsWeek)
          .mockImplementation((_, indexBase) =>
            indexBase === MOBILE_CRASH_GROUPS_INDEX_BASE ? null : Date.parse(WEEK_START)
          );

        const { state } = await runMobile(mobileState);

        expect(getSessionsIndices).not.toHaveBeenCalledWith(
          esClient,
          MOBILE_CRASH_GROUPS_COMPANION,
          signal
        );
        expect(summarizeSessions).toHaveBeenCalledWith(
          expect.objectContaining({ checkpoint: caughtUpState.checkpoint })
        );
        expect(state).not.toHaveProperty('companionsFrom');
      });

      it('puts a companion’s template when it is missing', async () => {
        jest.mocked(sessionsIndexTemplateExists).mockResolvedValue(false);

        await runMobile(mobileState);

        expect(putSessionsIndexTemplate).toHaveBeenCalledWith(
          internalClient,
          MOBILE_CRASH_GROUPS_COMPANION,
          signal
        );
      });
    });

    it('summarizes no event that retention would delete as soon as it was written', async () => {
      await run(caughtUpState, { retention: { enabled: true, periodDays: 7 } });

      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          earliest: sessionsSummariesEarliest(
            { enabled: true, periodDays: 7 },
            BROWSER_SESSIONS_PLATFORM.rebuildHours * 60 * 60 * 1000,
            NOW
          ),
        })
      );
    });

    it('has no floor of its own while sessions are kept', async () => {
      await run(caughtUpState);

      expect(summarizeSessions).toHaveBeenCalledWith(expect.objectContaining({ earliest: null }));
    });

    it('stays caught up when one run falls behind, and runs again right away', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue({ ...summarized, caughtUp: false });

      const result = await run(caughtUpState);

      expect(result.state.caughtUp).toBe(true);
      expect(result.runAt).toEqual(expect.any(Date));
    });

    it('waits for the interval once it has caught up', async () => {
      expect(await run(caughtUpState)).not.toHaveProperty('runAt');
    });

    it('logs when the summaries first catch up', async () => {
      await run({ ...caughtUpState, caughtUp: false });
      expect(logger.info).toHaveBeenCalledWith(
        'Digital Experience session summaries caught up with the events.'
      );

      logger.info.mockClear();
      await run(caughtUpState);
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('starts from the lookback with the first window when the state has no checkpoint', async () => {
      await run({ version: SESSIONS_VERSION });

      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({ checkpoint: null, windowMs: INITIAL_WINDOW_MS })
      );
    });
  });

  describe('where the summaries start', () => {
    // Readers bound what they ask the summaries for by it, so it follows the weeks that are
    // there rather than the period that should have left them. The retention task runs this one
    // as soon as it drops a week, so the bound never names a week that has gone.
    it('records it from the weeks the run found', async () => {
      const { state } = await run(caughtUpState);

      expect(oldestSessionsWeek).toHaveBeenCalledWith(
        [WEEK_INDEX],
        BROWSER_SESSIONS_PLATFORM.indexBase
      );
      expect(state.summariesFrom).toBe(WEEK_START);
    });

    it('has none before a week is written', async () => {
      jest.mocked(getSessionsIndices).mockResolvedValue([]);
      jest.mocked(oldestSessionsWeek).mockReturnValue(null);

      const { state } = await run(caughtUpState);

      expect(state.summariesFrom).toBeNull();
    });

    // Otherwise the comparisons and "New in" would wait for the next run after a rebuild.
    it('records the weeks a rebuild wrote in the same run', async () => {
      jest.mocked(getSessionsIndices).mockResolvedValueOnce([]).mockResolvedValueOnce([WEEK_INDEX]);
      jest
        .mocked(oldestSessionsWeek)
        .mockReturnValueOnce(null)
        .mockReturnValueOnce(Date.parse(WEEK_START));

      const { state } = await run({ ...caughtUpState, version: 0, summariesFrom: null });

      expect(summarizeSessions).toHaveBeenCalledWith(expect.objectContaining({ checkpoint: null }));
      expect(state.summariesFrom).toBe(WEEK_START);
    });

    // Refreshing it is optional, so it never throws away a rebuild's progress.
    it('keeps the rebuild’s progress when listing the weeks it wrote fails', async () => {
      jest
        .mocked(getSessionsIndices)
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('timed out'));
      jest.mocked(oldestSessionsWeek).mockReturnValue(null);

      const { state } = await run({ ...caughtUpState, version: 0, summariesFrom: null });

      expect(state).toMatchObject({
        checkpoint: summarized.checkpoint,
        lastError: null,
        summariesFrom: null,
      });
    });

    it('keeps the last one when the run failed, which may not have listed the weeks', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(new Error('cluster_block_exception'));

      const { state } = await run({ ...caughtUpState, summariesFrom: WEEK_START });

      expect(state.summariesFrom).toBe(WEEK_START);
    });
  });

  describe('where the summaries were first written', () => {
    const lookback = '2026-10-11T00:00:00.000Z';
    const rebuilt = { ...summarized, from: lookback };
    const earlier = '2026-10-01T00:00:00.000Z';

    it('records the start of the first run', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(rebuilt);

      const { state } = await run({});

      expect(state.summarizedFrom).toBe(lookback);
    });

    it('keeps it on a later run', async () => {
      const { state } = await run({ ...caughtUpState, summarizedFrom: earlier });

      expect(state.summarizedFrom).toBe(earlier);
    });

    it('resets it when the run skipped ahead of a checkpoint older than the lookback', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(rebuilt);

      const { state } = await run({
        ...caughtUpState,
        checkpoint: '2026-10-05T00:00:00.000Z',
        summarizedFrom: earlier,
      });

      expect(state.summarizedFrom).toBe(lookback);
    });

    it('resets it on a version rebuild', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(rebuilt);

      const { state } = await run({
        ...caughtUpState,
        version: SESSIONS_VERSION - 1,
        summarizedFrom: earlier,
      });

      expect(state.summarizedFrom).toBe(lookback);
    });

    it('resets it when every week was deleted', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(rebuilt);
      jest.mocked(oldestSessionsWeek).mockReturnValueOnce(null);

      const { state } = await run({
        ...caughtUpState,
        summariesFrom: WEEK_START,
        summarizedFrom: earlier,
      });

      expect(state.summarizedFrom).toBe(lookback);
    });

    it('clears it when a rebuild failed', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(new Error('esql timed out'));

      const { state } = await run({
        ...caughtUpState,
        version: SESSIONS_VERSION - 1,
        summarizedFrom: earlier,
      });

      expect(state.summarizedFrom).toBeNull();
    });
  });

  describe('the first sessions', () => {
    const noSessionsYet: SessionsTaskState = { ...caughtUpState, lastWriteAt: null };
    const wrote = (sessions: number) => ({ ...summarized, sessions });

    it('summarizes up to now in the same pass while no session was ever written', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(wrote(0));

      const { state } = await run(noSessionsYet);

      expect(summarizeSessions).toHaveBeenCalledTimes(1);
      expect(summarizeSessions).toHaveBeenCalledWith(expect.objectContaining({ reachNow: true }));
      expect(state.lastWriteAt).toBeNull();
      // A state from before the field is the same: nothing was written.
      await run({ ...noSessionsYet, lastWriteAt: undefined });
      expect(summarizeSessions).toHaveBeenLastCalledWith(
        expect.objectContaining({ reachNow: true })
      );
    });

    it('stops once a run wrote a session, and records when for the app to list them then', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(wrote(3));
      const { state } = await run(noSessionsYet);
      expect(state.lastWriteAt).toBe(AT);

      // The next run goes by the sync delay, and keeps the time of the last write when it has none.
      jest.mocked(summarizeSessions).mockClear().mockResolvedValue(wrote(0));
      const next = await run(state);
      expect(summarizeSessions).toHaveBeenCalledWith(expect.objectContaining({ reachNow: false }));
      expect(next.state.lastWriteAt).toBe(AT);
    });

    it('starts over with a rebuild, which drops the sessions', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue(wrote(0));

      const { state } = await run({
        ...caughtUpState,
        version: SESSIONS_VERSION - 1,
        lastWriteAt: minutesAgo(5),
      });

      expect(summarizeSessions).toHaveBeenCalledWith(expect.objectContaining({ reachNow: true }));
      expect(state.lastWriteAt).toBeNull();
    });
  });

  describe('failures', () => {
    it('keeps the previous state and the error, so the next run retries from the checkpoint', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(new Error('esql timed out'));

      expect(await run(caughtUpState)).toEqual({
        state: {
          ...caughtUpState,
          lastRunAt: AT,
          lastError: { message: 'esql timed out', at: AT },
          apiKeyInvalid: false,
          failedApiKeyId: null,
        },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Summarizing Digital Experience sessions failed: esql timed out'
      );
    });

    it('starts the rebuild over when the run that recreated the index fails', async () => {
      jest.mocked(getSessionsIndices).mockResolvedValue([]);
      jest.mocked(oldestSessionsWeek).mockReturnValue(null);
      jest.mocked(summarizeSessions).mockRejectedValue(new Error('esql timed out'));

      const { state } = await run({ ...caughtUpState, summariesFrom: WEEK_START });

      expect(state).toMatchObject({
        checkpoint: null,
        caughtUp: false,
        windowMs: INITIAL_WINDOW_MS,
        lastError: { message: 'esql timed out', at: AT },
      });
    });

    it('starts the rebuild over when a run of a new version fails', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(new Error('esql timed out'));

      const { state } = await run({ ...caughtUpState, version: SESSIONS_VERSION - 1 });

      expect(state).toMatchObject({
        version: SESSIONS_VERSION - 1,
        checkpoint: null,
        caughtUp: false,
      });
    });

    it('stops at a failed step', async () => {
      jest.mocked(getSessionsIndices).mockRejectedValue(new Error('cluster_block_exception'));

      const { state } = await run(caughtUpState);

      expect(summarizeSessions).not.toHaveBeenCalled();
      expect(state.lastError?.message).toBe('cluster_block_exception');
    });

    it('marks the API key invalid when Elasticsearch rejects it, with its id', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(esError(401));

      const { state } = await run(caughtUpState);

      expect(state).toMatchObject({ apiKeyInvalid: true, failedApiKeyId: 'key-1' });
    });

    it('marks it invalid without an id when the request does not tell it', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(esError(401));

      const { state } = await run(caughtUpState, { apiKeyId: null });

      expect(state).toMatchObject({ apiKeyInvalid: true, failedApiKeyId: null });
    });

    it.each([
      ['a 403', esError(403)],
      ['another error', new Error('401 in a message')],
    ])('does not mark the API key invalid for %s', async (_name, error) => {
      jest.mocked(summarizeSessions).mockRejectedValue(error);

      expect((await run({ ...caughtUpState, apiKeyInvalid: true })).state.apiKeyInvalid).toBe(
        false
      );
    });

    it('logs an error only when it changes', async () => {
      jest.mocked(summarizeSessions).mockRejectedValue(new Error('esql timed out'));
      const failing = {
        ...caughtUpState,
        lastError: { message: 'esql timed out', at: minutesAgo(1) },
      };

      await run(failing);
      expect(logger.warn).not.toHaveBeenCalled();

      jest.mocked(summarizeSessions).mockRejectedValue(new Error('no shards available'));
      await run(failing);
      expect(logger.warn).toHaveBeenCalledWith(
        'Summarizing Digital Experience sessions failed: no shards available'
      );
    });

    it('clears the error and logs when a run succeeds again', async () => {
      const { state } = await run({
        ...caughtUpState,
        lastError: { message: 'esql timed out', at: minutesAgo(1) },
        apiKeyInvalid: true,
      });

      expect(state).toEqual(expect.objectContaining({ lastError: null, apiKeyInvalid: false }));
      expect(logger.info).toHaveBeenCalledWith(
        'Summarizing Digital Experience sessions works again.'
      );
    });
  });

  describe('a platform that rebuilds its recent sessions', () => {
    const mobileState: SessionsTaskState = { ...caughtUpState, version: MOBILE_SESSIONS_VERSION };
    const runMobile = (state: SessionsTaskState) =>
      run(state, { platform: MOBILE_SESSIONS_PLATFORM });
    const reconcileCall = () => jest.mocked(summarizeSessions).mock.calls[1]?.[0];

    it('starts a pass over the day before the checkpoint once caught up', async () => {
      const { state } = await runMobile(mobileState);

      const checkpoint = Date.parse(summarized.checkpoint);
      expect(reconcileCall()).toEqual(
        expect.objectContaining({
          platform: MOBILE_SESSIONS_PLATFORM,
          checkpoint: new Date(checkpoint - RECONCILE_MS).toISOString(),
          until: checkpoint,
          rebuildUntil: checkpoint,
          windowMs: INITIAL_WINDOW_MS,
        })
      );
      expect(state).toEqual(
        expect.objectContaining({
          checkpoint: summarized.checkpoint,
          lastError: null,
          reconcileFrom: null,
          reconcileUntil: null,
          lastReconcileStartedAt: AT,
        })
      );
    });

    it('carries on with a pass under way, rebuilding up to the regular checkpoint', async () => {
      const passState: SessionsTaskState = {
        ...mobileState,
        reconcileFrom: minutesAgo(600),
        reconcileUntil: minutesAgo(10),
        reconcileWindowMs: 3 * INITIAL_WINDOW_MS,
        lastReconcileStartedAt: minutesAgo(5),
      };
      jest
        .mocked(summarizeSessions)
        .mockResolvedValueOnce(summarized)
        .mockResolvedValueOnce({
          from: minutesAgo(600),
          checkpoint: minutesAgo(300),
          windowMs: 6 * INITIAL_WINDOW_MS,
          caughtUp: false,
          sessions: 40,
        });

      const { state } = await runMobile(passState);

      expect(reconcileCall()).toEqual(
        expect.objectContaining({
          checkpoint: minutesAgo(600),
          until: Date.parse(minutesAgo(10)),
          rebuildUntil: Date.parse(summarized.checkpoint),
          windowMs: 3 * INITIAL_WINDOW_MS,
        })
      );
      expect(state).toEqual(
        expect.objectContaining({
          reconcileFrom: minutesAgo(300),
          reconcileUntil: minutesAgo(10),
          reconcileWindowMs: 6 * INITIAL_WINDOW_MS,
          lastReconcileStartedAt: minutesAgo(5),
        })
      );
    });

    it('waits for the interval after the last pass started', async () => {
      const recent = new Date(NOW - RECONCILE_INTERVAL_MS + MINUTE_MS).toISOString();

      const { state } = await runMobile({ ...mobileState, lastReconcileStartedAt: recent });

      expect(summarizeSessions).toHaveBeenCalledTimes(1);
      expect(state.lastReconcileStartedAt).toBe(recent);
    });

    it('waits while the new events are behind', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue({ ...summarized, caughtUp: false });

      const { runAt } = await runMobile(mobileState);

      expect(summarizeSessions).toHaveBeenCalledTimes(1);
      expect(runAt).toEqual(expect.any(Date));
    });

    it('waits for the interval after a rebuild, which read every event anyway', async () => {
      const { state } = await runMobile({});

      expect(summarizeSessions).toHaveBeenCalledTimes(1);
      expect(state).toEqual(
        expect.objectContaining({ reconcileFrom: null, lastReconcileStartedAt: AT })
      );
    });

    it('keeps the new events summarized when the pass fails, and retries the pass', async () => {
      jest
        .mocked(summarizeSessions)
        .mockResolvedValueOnce(summarized)
        .mockRejectedValueOnce(new Error('esql timed out'));

      const { state } = await runMobile(mobileState);

      const checkpoint = Date.parse(summarized.checkpoint);
      expect(state).toEqual(
        expect.objectContaining({
          checkpoint: summarized.checkpoint,
          lastSuccessAt: AT,
          lastError: { message: 'esql timed out', at: AT },
          reconcileFrom: new Date(checkpoint - RECONCILE_MS).toISOString(),
          reconcileUntil: summarized.checkpoint,
          lastReconcileStartedAt: AT,
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(
        'Summarizing Digital Experience mobile sessions failed: esql timed out'
      );
    });

    it('never runs a pass for the browser sessions', async () => {
      await run(caughtUpState);

      expect(summarizeSessions).toHaveBeenCalledTimes(1);
    });
  });

  describe('bucket reconciliation for browser sessions', () => {
    const trackedFrom = minutesAgo(120);
    const bucketKey = String(
      Math.floor(Date.parse(minutesAgo(10)) / (5 * MINUTE_MS)) * 5 * MINUTE_MS
    );

    it('tracks regular-pass bucket counts once initialized and passes merged state to reconcileDirtyBuckets', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue({
        ...summarized,
        observedBucketCounts: { [bucketKey]: 15 },
      });

      await run({
        ...caughtUpState,
        bucketTrackedFrom: trackedFrom,
        bucketCounts: { [bucketKey]: 40 },
        lastReconcileProbeAt: minutesAgo(10),
      });

      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          bucketTracking: { bucketMs: 5 * MINUTE_MS, horizonMs: 3 * 60 * MINUTE_MS },
        })
      );
      expect(reconcileDirtyBuckets).toHaveBeenCalledWith(
        expect.objectContaining({
          state: expect.objectContaining({
            bucketCounts: { [bucketKey]: 55 },
            bucketTrackedFrom: trackedFrom,
          }),
        })
      );
    });

    it('logs what a probe found late, and nothing when it found nothing', async () => {
      const lateState = { ...caughtUpState, bucketTrackedFrom: trackedFrom };
      jest.mocked(reconcileDirtyBuckets).mockImplementationOnce(async ({ state }) => ({
        state,
        probed: true,
        dirtyBuckets: 2,
        rebuiltSessions: 3,
        skippedBuckets: 0,
        finished: true,
      }));

      await run(lateState);
      expect(logger.info).toHaveBeenCalledWith(
        'Digital Experience sessions: the hourly probe found events arrived late in 2 buckets; rebuilt 3 sessions.'
      );

      jest.mocked(logger.info).mockClear();
      await run(lateState);
      expect(logger.info).not.toHaveBeenCalledWith(expect.stringContaining('arrived late'));
    });

    it('preserves regular-pass checkpoint and merged bucket counts when bucket reconcile fails', async () => {
      jest.mocked(summarizeSessions).mockResolvedValue({
        ...summarized,
        observedBucketCounts: { [bucketKey]: 7 },
      });
      jest.mocked(reconcileDirtyBuckets).mockRejectedValue(new Error('probe failed'));

      const { state } = await run({
        ...caughtUpState,
        bucketTrackedFrom: trackedFrom,
        bucketCounts: { [bucketKey]: 20 },
      });

      expect(state).toEqual(
        expect.objectContaining({
          checkpoint: summarized.checkpoint,
          bucketCounts: { [bucketKey]: 27 },
          bucketTrackedFrom: trackedFrom,
          lastError: { message: 'probe failed', at: AT },
        })
      );
    });

    it('resets bucket tracking on a full rebuild so baselines re-seed once caught up', async () => {
      jest.mocked(sessionsIndexTemplateExists).mockResolvedValue(false);
      jest.mocked(getSessionsIndices).mockResolvedValue([]);
      jest.mocked(oldestSessionsWeek).mockReturnValue(null);

      await run({
        ...caughtUpState,
        summariesFrom: WEEK_START,
        bucketTrackedFrom: trackedFrom,
        bucketCounts: { [bucketKey]: 99 },
        lastRecentProbeAt: minutesAgo(5),
      });

      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.not.objectContaining({ bucketTracking: expect.anything() })
      );
      expect(reconcileDirtyBuckets).toHaveBeenCalledWith(
        expect.objectContaining({
          state: {
            bucketCounts: {},
            bucketTrackedFrom: null,
            lastReconcileProbeAt: null,
            lastRecentProbeAt: null,
          },
        })
      );
    });

    it('waits for the newest event the pipeline has delivered, at most 3 minutes', async () => {
      jest.mocked(syncWatermark).mockResolvedValue(NOW - 2 * MINUTE_MS);

      await run(caughtUpState);

      expect(syncWatermark).toHaveBeenCalledWith(
        esClient,
        BROWSER_SESSIONS_PLATFORM.events,
        NOW,
        3 * MINUTE_MS,
        signal
      );
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({ until: NOW - 2 * MINUTE_MS })
      );
    });

    it("does not wait for the pipeline in a run catching up, which the sync delay doesn't reach", async () => {
      await run({ ...caughtUpState, caughtUp: false });

      expect(syncWatermark).not.toHaveBeenCalled();
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.not.objectContaining({ until: expect.anything() })
      );
    });

    it('lets the first sessions reach now, with only their checkpoint held at the watermark', async () => {
      jest.mocked(syncWatermark).mockResolvedValue(NOW - 2 * MINUTE_MS);

      await run({ ...caughtUpState, lastWriteAt: null });

      // The watermark never passes the sync delay, so as the end of the pass it would undo `reachNow`.
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({ reachNow: true, settledUntil: NOW - 2 * MINUTE_MS })
      );
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.not.objectContaining({ until: expect.anything() })
      );
    });

    it('leaves the wait for the end of the run out while runs are slow', async () => {
      await run({ ...caughtUpState, slowRuns: true });
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.objectContaining({ waitForRefreshAtEnd: false })
      );

      jest.mocked(summarizeSessions).mockClear();
      await run({ ...caughtUpState, slowRuns: false });
      expect(summarizeSessions).toHaveBeenCalledWith(
        expect.not.objectContaining({ waitForRefreshAtEnd: expect.anything() })
      );
    });

    it('waits for Elasticsearch to show what it writes only in a run that may probe', async () => {
      const tracked = {
        ...caughtUpState,
        bucketTrackedFrom: trackedFrom,
        lastReconcileProbeAt: minutesAgo(20),
      };

      await run({ ...tracked, lastRecentProbeAt: minutesAgo(10) });
      expect(summarizeSessions).toHaveBeenLastCalledWith(
        expect.objectContaining({ waitForRefreshAfter: NOW - 3 * 60 * MINUTE_MS })
      );

      await run({ ...tracked, lastRecentProbeAt: minutesAgo(3) });
      expect(summarizeSessions).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ waitForRefreshAfter: expect.anything() })
      );
    });

    describe('while runs are slow', () => {
      const due = {
        ...caughtUpState,
        bucketTrackedFrom: trackedFrom,
        lastReconcileProbeAt: minutesAgo(20),
        lastRecentProbeAt: minutesAgo(10),
      };
      /** Makes the run's regular pass take `ms`. */
      const takes = (ms: number) => {
        let clock = NOW;
        const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => clock);
        jest.mocked(summarizeSessions).mockImplementation(async () => {
          clock += ms;
          return summarized;
        });
        return dateNow;
      };
      const hourlyNotDue = () =>
        jest.mocked(reconcileDirtyBuckets).mockImplementation(async ({ state }) => ({
          state,
          probed: false,
          dirtyBuckets: 0,
          rebuiltSessions: 0,
          skippedBuckets: 0,
          finished: true,
        }));

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('skip the 10-minute probe and the refresh waits, but not the hourly probe', async () => {
        hourlyNotDue();

        await run({ ...due, slowRuns: true });

        expect(summarizeSessions).toHaveBeenCalledWith(
          expect.not.objectContaining({ waitForRefreshAfter: expect.anything() })
        );
        expect(reconcileDirtyBuckets).toHaveBeenCalled();
        expect(reconcileRecentBuckets).not.toHaveBeenCalled();
      });

      it('start once a run takes 30 s, and say so', async () => {
        hourlyNotDue();
        takes(30_000);

        const { state } = await run(due);

        expect(state).toEqual(expect.objectContaining({ lastRunMs: 30_000, slowRuns: true }));
        expect(logger.info).toHaveBeenCalledWith(
          expect.stringContaining('a run took 30s, so runs skip the 10-minute probe')
        );
      });

      it('go on through a run between 15 and 30 s', async () => {
        hourlyNotDue();
        takes(20_000);

        const { state } = await run({ ...due, slowRuns: true });

        expect(state).toEqual(expect.objectContaining({ lastRunMs: 20_000, slowRuns: true }));
        expect(logger.info).not.toHaveBeenCalledWith(expect.stringContaining('a run took'));
      });

      it('end once a run takes 15 s or less, and say so', async () => {
        hourlyNotDue();
        takes(15_000);

        const { state } = await run({ ...due, slowRuns: true });

        expect(state).toEqual(expect.objectContaining({ lastRunMs: 15_000, slowRuns: false }));
        expect(logger.info).toHaveBeenCalledWith(
          expect.stringContaining('so runs probe for late events every 10 minutes again')
        );
      });
    });

    it('leaves the mobile sessions at the sync delay', async () => {
      await run(caughtUpState, { platform: MOBILE_SESSIONS_PLATFORM });

      expect(syncWatermark).not.toHaveBeenCalled();
      expect(summarizeSessions).toHaveBeenNthCalledWith(
        1,
        expect.not.objectContaining({ until: expect.anything() })
      );
    });

    describe('the recent probe', () => {
      const tracked = {
        ...caughtUpState,
        bucketTrackedFrom: trackedFrom,
        bucketCounts: { [bucketKey]: 40 },
        lastReconcileProbeAt: minutesAgo(20),
      };
      const hourlyNotDue = () =>
        jest.mocked(reconcileDirtyBuckets).mockImplementation(async ({ state }) => ({
          state,
          probed: false,
          dirtyBuckets: 0,
          rebuiltSessions: 0,
          skippedBuckets: 0,
          finished: true,
        }));

      it('runs when the hourly probe is not due, on the merged counts, with its own budget', async () => {
        hourlyNotDue();
        jest.mocked(summarizeSessions).mockResolvedValue({
          ...summarized,
          observedBucketCounts: { [bucketKey]: 15 },
        });

        const { state } = await run({ ...tracked, lastRecentProbeAt: minutesAgo(10) });

        expect(reconcileRecentBuckets).toHaveBeenCalledWith(
          expect.objectContaining({
            budgetMs: 20_000,
            state: expect.objectContaining({ bucketCounts: { [bucketKey]: 55 } }),
          })
        );
        expect(state.lastRecentProbeAt).toBe(AT);
      });

      it('does not run in a run the hourly probe ran in, which covered its buckets', async () => {
        await run(tracked);

        expect(reconcileRecentBuckets).not.toHaveBeenCalled();
      });

      it('still runs in a run the hourly probe failed in, which keeps the error', async () => {
        jest.mocked(reconcileDirtyBuckets).mockRejectedValue(new Error('probe failed'));

        const { state } = await run(tracked);

        expect(reconcileRecentBuckets).toHaveBeenCalled();
        expect(state).toEqual(
          expect.objectContaining({
            lastError: { message: 'probe failed', at: AT },
            lastRecentProbeAt: AT,
          })
        );
      });

      it('does not run while the hourly probe is cut short and resuming', async () => {
        jest.mocked(reconcileDirtyBuckets).mockImplementation(async ({ state }) => ({
          state,
          probed: true,
          dirtyBuckets: 3,
          rebuiltSessions: 1,
          skippedBuckets: 0,
          finished: false,
        }));

        const { state } = await run({ ...tracked, lastRecentProbeAt: minutesAgo(30) });

        expect(reconcileRecentBuckets).not.toHaveBeenCalled();
        expect(state).toEqual(
          expect.objectContaining({
            lastReconcileProbeAt: tracked.lastReconcileProbeAt,
            lastRecentProbeAt: minutesAgo(30),
          })
        );
      });

      it('waits its 10 minutes', async () => {
        hourlyNotDue();

        await run({ ...tracked, lastRecentProbeAt: minutesAgo(9) });

        expect(reconcileRecentBuckets).not.toHaveBeenCalled();
      });

      it('waits for a run with its budget left', async () => {
        hourlyNotDue();
        let clock = NOW;
        const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => clock);
        // The regular pass took 30 s of the run's 45, leaving less than the probe's 20.
        jest.mocked(summarizeSessions).mockImplementation(async () => {
          clock += 30_000;
          return summarized;
        });

        try {
          const { state } = await run(tracked);

          expect(reconcileRecentBuckets).not.toHaveBeenCalled();
          expect(state).toEqual(expect.objectContaining({ lastRecentProbeAt: null }));
        } finally {
          dateNow.mockRestore();
        }
      });

      it('only warns when it fails, keeping the checkpoint and waiting its turn', async () => {
        hourlyNotDue();
        jest.mocked(reconcileRecentBuckets).mockRejectedValue(new Error('recent failed'));

        const { state } = await run(tracked);

        expect(state).toEqual(
          expect.objectContaining({
            checkpoint: summarized.checkpoint,
            lastError: null,
            lastRecentProbeAt: AT,
            bucketCounts: { [bucketKey]: 40 },
          })
        );
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('recent failed'));
      });
    });
  });
});

describe('reconcilePassOf', () => {
  const checkpoint = minutesAgo(2);

  it('starts the first pass right away', () => {
    expect(reconcilePassOf({}, checkpoint, NOW)).toEqual({
      from: new Date(Date.parse(checkpoint) - RECONCILE_MS).toISOString(),
      until: checkpoint,
      windowMs: INITIAL_WINDOW_MS,
      startedAt: AT,
    });
  });

  it('starts the next once the interval has passed since the last one started', () => {
    const due = new Date(NOW - RECONCILE_INTERVAL_MS).toISOString();

    expect(reconcilePassOf({ lastReconcileStartedAt: due }, checkpoint, NOW)).toEqual(
      expect.objectContaining({ until: checkpoint, startedAt: AT })
    );
  });
});

describe('registerSessionsTask', () => {
  const setup = (platform = BROWSER_SESSIONS_PLATFORM) => {
    const core = coreMock.createSetup();
    const logger = loggingSystemMock.createLogger();
    const taskManager = taskManagerMock.createSetup();
    const getSettings = jest.fn().mockResolvedValue({
      frequency: '1m',
      concurrency: 2,
      retention: { enabled: false, periodDays: 30 },
    });
    registerSessionsTask({
      platform,
      core,
      logger,
      taskManager,
      configuredConcurrency: 2,
      getSettings,
    });
    const definitions: TaskDefinitionRegistry =
      taskManager.registerTaskDefinitions.mock.calls[0][0];
    return { core, getSettings, definition: definitions[platform.taskType] };
  };

  beforeEach(() => {
    jest.mocked(getSessionsIndices).mockResolvedValue([WEEK_INDEX]);
    jest.mocked(oldestSessionsWeek).mockReturnValue(Date.parse(WEEK_START));
    jest.mocked(summarizeSessions).mockResolvedValue(summarized);
    jest.mocked(syncWatermark).mockResolvedValue(NOW - MINUTE_MS);
    jest.mocked(reconcileDirtyBuckets).mockImplementation(async ({ state }) => ({
      state,
      probed: true,
      dirtyBuckets: 0,
      rebuiltSessions: 0,
      skippedBuckets: 0,
      finished: true,
    }));
    jest.mocked(reconcileRecentBuckets).mockImplementation(async ({ state }) => ({
      state: { ...state, lastRecentProbeAt: AT },
      probed: true,
      dirtyBuckets: 0,
      rebuiltSessions: 0,
      skippedBuckets: 0,
      finished: true,
    }));
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('registers a task that a stuck query cannot hold for long', () => {
    const { definition } = setup();

    // kibana.yml runs 2 queries at once, about 50 MB of ids and queries, so it claims an ordinary share.
    expect(definition).toEqual(expect.objectContaining({ timeout: '5m', cost: TaskCost.Normal }));
    expect(Object.keys(definition.stateSchemaByVersion ?? {})).toEqual(['1']);
  });

  it('keeps a single state version for a task with companions', () => {
    const { definition } = setup(MOBILE_SESSIONS_PLATFORM);

    expect(Object.keys(definition.stateSchemaByVersion ?? {})).toEqual(['1']);
  });

  // The crash groups are a few rows a batch, written page by page: measured, they add no memory.
  it('costs the mobile task as the browser one, whatever its companions', () => {
    expect(setup(MOBILE_SESSIONS_PLATFORM).definition.cost).toBe(TaskCost.Normal);
    expect(setup().definition.cost).toBe(TaskCost.Normal);
  });

  it.each([
    [1, TaskCost.Normal],
    [2, TaskCost.Normal],
    [3, TaskCost.Large],
    [4, TaskCost.Large],
  ])('costs Task Manager more as the summary queries run %s at a time', (concurrency, cost) => {
    expect(taskCostOf(concurrency)).toBe(cost);
  });

  it('validates the state of version 1 and keeps it as it is', () => {
    const { definition } = setup();
    const version1 = definition.stateSchemaByVersion?.[1];

    expect(version1?.schema.validate(caughtUpState)).toEqual(caughtUpState);
    expect(version1?.schema.validate({})).toEqual({});
    expect(
      version1?.schema.validate({
        ...caughtUpState,
        bucketCounts: { '1762770000000': 42 },
        bucketTrackedFrom: minutesAgo(120),
        lastReconcileProbeAt: minutesAgo(1),
      })
    ).toEqual({
      ...caughtUpState,
      bucketCounts: { '1762770000000': 42 },
      bucketTrackedFrom: minutesAgo(120),
      lastReconcileProbeAt: minutesAgo(1),
    });
    expect(() => version1?.schema.validate({ caughtUp: 'yes' })).toThrow();
    expect(version1?.up(caughtUpState)).toBe(caughtUpState);
    expect(() => version1?.schema.validate({ reconcileFrom: minutesAgo(1) })).toThrow();
  });

  it('registers the mobile task under its own type, with the state of its passes', () => {
    const { definition } = setup(MOBILE_SESSIONS_PLATFORM);
    const reconcilingState: SessionsTaskState = {
      ...caughtUpState,
      reconcileFrom: minutesAgo(600),
      reconcileUntil: minutesAgo(10),
      reconcileWindowMs: INITIAL_WINDOW_MS,
      lastReconcileStartedAt: minutesAgo(5),
    };

    expect(definition).toEqual(
      expect.objectContaining({ title: 'Digital Experience mobile session summaries' })
    );
    expect(definition.stateSchemaByVersion?.[1]?.schema.validate(reconcilingState)).toEqual(
      reconcilingState
    );
  });

  it('runs with the API key of the user who enabled sessions, and the internal user for the template', async () => {
    const { core, definition } = setup();
    const [coreStart] = await core.getStartServices();
    const { client } = coreStart.elasticsearch;
    const fakeRequest = httpServerMock.createKibanaRequest();
    const { signal } = new AbortController();

    const result = await definition
      .createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: taskManagerMock.createTask({ state: {}, schedule: { interval: '1m' } }),
          fakeRequest,
          signal,
        })
      )
      .run();

    expect(client.asScoped).toHaveBeenCalledWith(fakeRequest);
    const scopedClient = jest.mocked(client.asScoped).mock.results[0].value.asCurrentUser;
    // The platform the run gets writes the Kibana URL on each summary, so it is a copy.
    expect(putSessionsIndexTemplate).toHaveBeenCalledWith(
      client.asInternalUser,
      expect.objectContaining({
        indexBase: BROWSER_SESSIONS_PLATFORM.indexBase,
        taskType: BROWSER_SESSIONS_PLATFORM.taskType,
      }),
      signal
    );
    expect(summarizeSessions).toHaveBeenCalledWith(
      expect.objectContaining({ esClient: scopedClient, signal, concurrency: 2 })
    );
    expect(result).toEqual({
      state: expect.objectContaining({ version: SESSIONS_VERSION, lastError: null }),
    });
  });

  it("names its Kibana's public base URL on every summary it writes", async () => {
    const { core, definition } = setup();
    const [coreStart] = await core.getStartServices();
    const publicBaseUrl = coreStart.http.basePath.publicBaseUrl;

    await definition
      .createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: taskManagerMock.createTask({ state: {}, schedule: { interval: '1m' } }),
          fakeRequest: httpServerMock.createKibanaRequest(),
          signal: new AbortController().signal,
        })
      )
      .run();

    const [{ platform }] = jest.mocked(summarizeSessions).mock.calls[0];
    const [document] = platform.toDocuments([
      {
        service: 'shop',
        session: 'abc',
        start_time: '2026-12-09T10:00:00.000Z',
        end_time: '2026-12-09T10:01:00.000Z',
      },
    ]);
    expect(publicBaseUrl).toEqual(expect.any(String));
    expect(document).toEqual(expect.objectContaining({ kibana_url: publicBaseUrl }));
  });

  it('reads its settings at the start of every run, so saved ones apply from the next', async () => {
    const { definition, getSettings } = setup();
    const runner = () =>
      definition
        .createTaskRunner(
          taskManagerMock.createRunContext({
            taskInstance: taskManagerMock.createTask({
              state: caughtUpState,
              schedule: { interval: '1m' },
            }),
            fakeRequest: httpServerMock.createKibanaRequest(),
          })
        )
        .run();

    expect(await runner()).not.toHaveProperty('schedule');
    getSettings.mockResolvedValue({
      frequency: '5m',
      concurrency: 4,
      retention: { enabled: false, periodDays: 30 },
    });
    const result = await runner();

    expect(getSettings).toHaveBeenCalledTimes(2);
    expect(summarizeSessions).toHaveBeenLastCalledWith(expect.objectContaining({ concurrency: 4 }));
    expect(result).toEqual(expect.objectContaining({ schedule: { interval: '5m' } }));
  });

  it('reads nothing without an API key', async () => {
    const { core, definition } = setup();
    const [coreStart] = await core.getStartServices();

    const result = await definition
      .createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: taskManagerMock.createTask({
            state: caughtUpState,
            schedule: { interval: '1m' },
          }),
        })
      )
      .run();

    expect(coreStart.elasticsearch.client.asScoped).not.toHaveBeenCalled();
    expect(summarizeSessions).not.toHaveBeenCalled();
    expect(result).toEqual({
      state: expect.objectContaining({
        checkpoint: caughtUpState.checkpoint,
        lastError: expect.objectContaining({ message: NO_API_KEY_MESSAGE }),
      }),
    });
  });
});

describe('withConfiguredInterval', () => {
  const result = { state: { caughtUp: true } };

  it('keeps the run result when the task has the configured interval', () => {
    expect(withConfiguredInterval(result, '1m', '1m')).toBe(result);
  });

  it('applies a changed interval from the next run', () => {
    expect(withConfiguredInterval(result, '1m', '5m')).toEqual({
      state: result.state,
      schedule: { interval: '5m' },
    });
  });

  it('runs again right away first, while the task is behind', () => {
    const behind = { ...result, runAt: new Date() };

    expect(withConfiguredInterval(behind, '1m', '5m')).toBe(behind);
  });
});

describe('setUpSessionsTask', () => {
  const definition = { id: SESSIONS_TASK_ID, taskType: SESSIONS_TASK_TYPE, interval: '5m' };
  const notFound = () =>
    SavedObjectsErrorHelpers.createGenericNotFoundError('task', SESSIONS_TASK_ID);
  const task = (overrides: Partial<ConcreteTaskInstance> = {}): ConcreteTaskInstance =>
    ({
      id: SESSIONS_TASK_ID,
      taskType: SESSIONS_TASK_TYPE,
      schedule: { interval: '1m' },
      params: { kept: true },
      state: { checkpoint: '2026-11-10T11:00:00.000Z', caughtUp: true },
      stateVersion: 1,
      enabled: true,
      userScope: { apiKeyId: 'key-1', apiKeyCreatedByUser: false, spaceId: DEFAULT_SPACE_ID },
      ...overrides,
    }) as ConcreteTaskInstance;

  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  const request = httpServerMock.createKibanaRequest();
  const setUp = (rotate: boolean, overrides: Partial<typeof definition> = {}) =>
    setUpSessionsTask({
      taskManager,
      request,
      definition: { ...definition, ...overrides },
      rotate,
    });

  beforeEach(() => {
    taskManager = taskManagerMock.createStart();
  });

  it('creates a missing task with a key of the requesting user, at the configured interval', async () => {
    taskManager.get.mockRejectedValue(notFound());

    await setUp(false);

    expect(taskManager.schedule).toHaveBeenCalledWith(
      {
        ...{ id: SESSIONS_TASK_ID, taskType: SESSIONS_TASK_TYPE },
        schedule: { interval: '5m' },
        params: {},
        state: {},
      },
      { request }
    );
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('schedules the mobile request rollups task the same way', async () => {
    taskManager.get.mockRejectedValue(notFound());

    await setUp(false, { id: MOBILE_REQUESTS_TASK_ID, taskType: MOBILE_REQUESTS_TASK_TYPE });

    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: MOBILE_REQUESTS_TASK_ID, taskType: MOBILE_REQUESTS_TASK_TYPE }),
      { request }
    );
  });

  it('leaves a task someone else created meanwhile as it is, key included', async () => {
    taskManager.get.mockRejectedValue(notFound());
    taskManager.schedule.mockRejectedValue(
      SavedObjectsErrorHelpers.createConflictError('task', SESSIONS_TASK_ID)
    );

    await expect(setUp(false)).resolves.toBeUndefined();
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('leaves a task whose key works alone, unless asked to give it a new one', async () => {
    taskManager.get.mockResolvedValue(task());

    await setUp(false);
    expect(taskManager.schedule).not.toHaveBeenCalled();
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();

    await setUp(true);
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      {
        id: SESSIONS_TASK_ID,
        taskType: SESSIONS_TASK_TYPE,
        schedule: { interval: '5m' },
        params: {},
        state: {},
      },
      { request, regenerateApiKey: true, includeRunningTasks: true }
    );
  });

  it('gives a task whose key Elasticsearch rejected a new one, keeping its state', async () => {
    taskManager.get.mockResolvedValue(
      task({ state: { apiKeyInvalid: true, failedApiKeyId: 'key-1' } })
    );

    await setUp(false);

    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ id: SESSIONS_TASK_ID }),
      { request, regenerateApiKey: true, includeRunningTasks: true }
    );
  });

  it('leaves a task that was given a working key since its key failed', async () => {
    taskManager.get.mockResolvedValue(
      task({ state: { apiKeyInvalid: true, failedApiKeyId: 'key-0' } })
    );

    await setUp(false);

    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('never repairs a task that was turned off', async () => {
    taskManager.get.mockResolvedValue(task({ enabled: false, userScope: undefined }));

    await setUp(false);

    expect(taskManager.removeIfExists).not.toHaveBeenCalled();
    expect(taskManager.schedule).not.toHaveBeenCalled();
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('schedules a task without a key again with its state, as Task Manager only replaces a key a task has', async () => {
    const keyless = task({ userScope: undefined });
    taskManager.get
      .mockResolvedValueOnce(keyless)
      .mockResolvedValueOnce(
        task({
          userScope: { apiKeyId: 'key-2', apiKeyCreatedByUser: false, spaceId: DEFAULT_SPACE_ID },
        })
      );

    await setUp(false);

    expect(taskManager.removeIfExists).toHaveBeenCalledWith(SESSIONS_TASK_ID);
    expect(taskManager.schedule).toHaveBeenCalledWith(
      {
        id: SESSIONS_TASK_ID,
        taskType: SESSIONS_TASK_TYPE,
        schedule: keyless.schedule,
        params: keyless.params,
        state: keyless.state,
        stateVersion: keyless.stateVersion,
        enabled: true,
      },
      { request }
    );
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('fails a repair that left the task without a key', async () => {
    taskManager.get.mockResolvedValue(task({ userScope: undefined }));

    await expect(setUp(false)).rejects.toThrow('has no API key after it was scheduled again');
  });

  it('fails when Task Manager cannot give the task a key', async () => {
    taskManager.get.mockResolvedValue(task());
    taskManager.ensureScheduled.mockRejectedValue(new Error('unable to grant an API key'));

    await expect(setUp(true)).rejects.toThrow('unable to grant an API key');
  });
});

describe('apiKeyIdOf', () => {
  const requestWith = (authorization?: string) =>
    httpServerMock.createKibanaRequest({ headers: authorization ? { authorization } : {} });
  const apiKey = (value: string) => `ApiKey ${Buffer.from(value).toString('base64')}`;

  it('reads the id of an Elasticsearch API key', () => {
    expect(apiKeyIdOf(requestWith(apiKey('VuaCfGcBCdbkQm-e5aOx:ui2lp2axTNmsyakw9tvNnw')))).toBe(
      'VuaCfGcBCdbkQm-e5aOx'
    );
  });

  it.each([
    ['no credentials', undefined],
    ['basic credentials', `Basic ${Buffer.from('elastic:changeme').toString('base64')}`],
    ['a key that is not base64 of an id and a secret', 'ApiKey essu_dGhpcyBpcyBub3Q'],
  ])('has no id for %s', (_name, authorization) => {
    expect(apiKeyIdOf(requestWith(authorization))).toBeNull();
  });
});
