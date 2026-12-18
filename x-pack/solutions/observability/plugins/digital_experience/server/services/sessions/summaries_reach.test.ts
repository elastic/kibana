/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  MOBILE_SESSIONS_TASK_ID,
  MOBILE_SESSIONS_VERSION,
  SESSIONS_LOOKBACK_DAYS,
  SESSIONS_MAX_SESSION_MS,
  SESSIONS_TASK_ID,
  SESSIONS_VERSION,
} from '../../../common/sessions';
import {
  getMobileComparisonFrom,
  getMobileSummariesCoverage,
  getSummariesReach,
} from './summaries_reach';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { CROSS_PROJECT_INDICES, LOCAL_INDICES, resolveIndices } from '../../../common/indices';

const CHECKPOINT = '2026-11-20T15:28:00.000Z';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.UTC(2026, 10, 20, 16);
/** Where the summaries start with every week the lookback covers, slack included. */
const LOOKBACK_FROM = NOW - SESSIONS_LOOKBACK_DAYS * DAY - MINUTE;
/** Older than the lookback, so the weeks the task has cover all of it. */
const OLDEST_WEEK = new Date(Date.UTC(2026, 9, 5)).toISOString();

describe('getSummariesReach', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  const withTask = (state: Record<string, unknown>, interval = '1m') =>
    taskManager.get.mockResolvedValue(
      taskManagerMock.createTask({ id: SESSIONS_TASK_ID, state, schedule: { interval } })
    );

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    taskManager = taskManagerMock.createStart();
    logger = loggingSystemMock.createLogger();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is the checkpoint of the browser summaries task, with the lag threshold of its schedule', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT, summariesFrom: OLDEST_WEEK });

    // Three missed runs plus the 3 minutes the ingest watermark may wait.
    expect(await getSummariesReach(taskManager, logger)).toEqual({
      until: Date.parse(CHECKPOINT),
      lagThresholdMs: 6 * MINUTE,
      from: LOOKBACK_FROM,
      summarizedFrom: null,
    });
    expect(taskManager.get).toHaveBeenCalledWith(SESSIONS_TASK_ID);
  });

  it('reads where the mobile summaries start from the mobile task, null for another version', async () => {
    withTask({
      version: MOBILE_SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: OLDEST_WEEK,
    });
    expect(
      await getMobileComparisonFrom(taskManager, logger, Date.parse(CHECKPOINT), LOCAL_INDICES)
    ).toBe(LOOKBACK_FROM);
    expect(taskManager.get).toHaveBeenCalledWith(MOBILE_SESSIONS_TASK_ID);

    withTask({ version: MOBILE_SESSIONS_VERSION - 1, checkpoint: CHECKPOINT });
    expect(
      await getMobileComparisonFrom(taskManager, logger, Date.parse(CHECKPOINT), LOCAL_INDICES)
    ).toBeNull();
  });

  it('compares the mobile periods only while the summaries reach the end within their lag threshold', async () => {
    withTask({
      version: MOBILE_SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: OLDEST_WEEK,
    });
    const checkpoint = Date.parse(CHECKPOINT);

    // A minute and the full 5 minute threshold behind: their usual lag
    expect(
      await getMobileComparisonFrom(taskManager, logger, checkpoint + MINUTE, LOCAL_INDICES)
    ).toBe(LOOKBACK_FROM);
    expect(
      await getMobileComparisonFrom(taskManager, logger, checkpoint + 5 * MINUTE, LOCAL_INDICES)
    ).toBe(LOOKBACK_FROM);
    // A stalled task: the current period would miss sessions the previous one has
    expect(
      await getMobileComparisonFrom(taskManager, logger, checkpoint + 5 * MINUTE + 1, LOCAL_INDICES)
    ).toBeNull();
  });

  it("does not compare the mobile periods with remote clusters searched, whose summaries the task's reach says nothing of", async () => {
    withTask({
      version: MOBILE_SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: OLDEST_WEEK,
    });
    const end = Date.parse(CHECKPOINT);

    expect(
      await getMobileComparisonFrom(taskManager, logger, end, resolveIndices(['eu-west']))
    ).toBeNull();
    expect(
      await getMobileComparisonFrom(taskManager, logger, end, CROSS_PROJECT_INDICES)
    ).toBeNull();
  });

  it('still scores the current period where a lagging checkpoint stops the comparison', async () => {
    withTask({
      version: MOBILE_SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: OLDEST_WEEK,
    });
    const end = Date.parse(CHECKPOINT) + 5 * MINUTE + 1;

    expect(await getMobileSummariesCoverage(taskManager, logger, end, LOCAL_INDICES)).toEqual({
      comparisonFrom: null,
      scoredFrom: LOOKBACK_FROM,
    });
  });

  it('scores from where every searched cluster holds its summaries with remote clusters, but compares nothing', async () => {
    withTask({
      version: MOBILE_SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: OLDEST_WEEK,
    });
    const end = Date.parse(CHECKPOINT);
    const remoteFrom = LOOKBACK_FROM + DAY;
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue({
      aggregations: {
        indices: {
          buckets: [
            { key: 'eu-west:sessions-1', from: { value: remoteFrom }, until: { value: end } },
          ],
        },
      },
    } as never);

    // The remote started summarizing a day later than this cluster: a score starts there.
    expect(
      await getMobileSummariesCoverage(
        taskManager,
        logger,
        end,
        resolveIndices(['eu-west']),
        esClient
      )
    ).toEqual({ comparisonFrom: null, scoredFrom: remoteFrom });
    // Without a read of the remotes' summaries, no score.
    expect(
      await getMobileSummariesCoverage(taskManager, logger, end, CROSS_PROJECT_INDICES)
    ).toEqual({ comparisonFrom: null, scoredFrom: null });
  });

  it('has no start to score from where the reach is unknown, without a task or during a rebuild', async () => {
    const end = Date.parse(CHECKPOINT);

    expect(await getMobileSummariesCoverage(undefined, logger, end, LOCAL_INDICES)).toEqual({
      comparisonFrom: null,
      scoredFrom: null,
    });
    withTask({ version: MOBILE_SESSIONS_VERSION - 1, checkpoint: CHECKPOINT });
    expect(await getMobileSummariesCoverage(taskManager, logger, end, LOCAL_INDICES)).toEqual({
      comparisonFrom: null,
      scoredFrom: null,
    });
  });

  describe('where the mobile summaries really start', () => {
    const checkpoint = Date.parse(CHECKPOINT);
    const mobileTask = (summarizedFrom: number | undefined, oldestWeek: number) =>
      withTask({
        version: MOBILE_SESSIONS_VERSION,
        checkpoint: CHECKPOINT,
        summariesFrom: new Date(oldestWeek).toISOString(),
        ...(summarizedFrom === undefined
          ? {}
          : { summarizedFrom: new Date(summarizedFrom).toISOString() }),
      });

    it('reaches back past the lookback for a task that has run for longer', async () => {
      mobileTask(NOW - 40 * DAY, NOW - 42 * DAY);

      expect(await getMobileComparisonFrom(taskManager, logger, checkpoint, LOCAL_INDICES)).toBe(
        NOW - 40 * DAY
      );
      expect(
        await getMobileComparisonFrom(taskManager, logger, checkpoint, LOCAL_INDICES)
      ).toBeLessThan(LOOKBACK_FROM);
    });

    it('starts at the oldest week plus a session when it is later than the task start', async () => {
      const week = NOW - 10 * DAY;
      mobileTask(NOW - 40 * DAY, week);

      expect(await getMobileComparisonFrom(taskManager, logger, checkpoint, LOCAL_INDICES)).toBe(
        week + SESSIONS_MAX_SESSION_MS
      );
    });

    it('is null while the summaries lag past their threshold', async () => {
      mobileTask(NOW - 40 * DAY, NOW - 42 * DAY);

      expect(
        await getMobileComparisonFrom(
          taskManager,
          logger,
          checkpoint + 5 * MINUTE + 1,
          LOCAL_INDICES
        )
      ).toBeNull();
    });

    it('falls back to the lookback for a task without a start, and leaves the browser reach alone', async () => {
      mobileTask(undefined, NOW - 42 * DAY);
      expect(await getMobileComparisonFrom(taskManager, logger, checkpoint, LOCAL_INDICES)).toBe(
        LOOKBACK_FROM
      );

      withTask({
        version: SESSIONS_VERSION,
        checkpoint: CHECKPOINT,
        summariesFrom: new Date(NOW - 42 * DAY).toISOString(),
        summarizedFrom: new Date(NOW - 40 * DAY).toISOString(),
      });
      expect(await getSummariesReach(taskManager, logger)).toMatchObject({ from: LOOKBACK_FROM });
    });
  });

  it('allows a task that runs less often to lag further', async () => {
    withTask(
      { version: SESSIONS_VERSION, checkpoint: CHECKPOINT, summariesFrom: OLDEST_WEEK },
      '5m'
    );

    // Three missed runs plus the ingest watermark's 3 minutes.
    expect(await getSummariesReach(taskManager, logger)).toEqual({
      until: Date.parse(CHECKPOINT),
      lagThresholdMs: 18 * MINUTE,
      from: LOOKBACK_FROM,
      summarizedFrom: null,
    });
  });

  // Retention drops the weeks behind it, so a range starting before the oldest one left, which
  // holds no summaries any more, goes to the events. A session's length after it starts, as a
  // session that long could have started in the week that has gone and ended in this one.
  it('reaches back to the oldest week the task still has', async () => {
    const week = Date.UTC(2026, 10, 9);
    withTask({
      version: SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: new Date(week).toISOString(),
    });

    expect(await getSummariesReach(taskManager, logger)).toMatchObject({
      from: week + SESSIONS_MAX_SESSION_MS,
    });
  });

  it('reaches the lookback when its weeks go further back, as the task builds no more', async () => {
    withTask({
      version: SESSIONS_VERSION,
      checkpoint: CHECKPOINT,
      summariesFrom: new Date(Date.UTC(2024, 0, 1)).toISOString(),
    });

    expect(await getSummariesReach(taskManager, logger)).toMatchObject({ from: LOOKBACK_FROM });
  });

  // None written yet, or retention took the last one: either way there is nothing to read, and
  // naming the lookback would send readers to an index that answers with no sessions at all.
  it('is null for a task with no week of this version', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT, summariesFrom: null });

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
  });

  it('is null for summaries of another version, which the next run rebuilds', async () => {
    withTask({ version: SESSIONS_VERSION - 1, checkpoint: CHECKPOINT });

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
  });

  it('is null before the first run has a checkpoint', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: null });

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
  });

  it('is null before the task is scheduled, or without Task Manager', async () => {
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', SESSIONS_TASK_ID)
    );

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
    expect(await getSummariesReach(undefined, logger)).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is null, with a warning, when Task Manager fails', async () => {
    taskManager.get.mockRejectedValue(new Error('no shards available'));

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no shards available'));
  });
});
