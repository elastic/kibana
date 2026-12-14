/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import {
  SavedObjectsErrorHelpers,
  type CoreSetup,
  type ElasticsearchClient,
  type KibanaRequest,
  type Logger,
} from '@kbn/core/server';
import { HTTPAuthorizationHeader } from '@kbn/core-security-server';
import { isResponseError } from '@kbn/es-errors';
import { TaskCost, decodeStoredApiKey } from '@kbn/task-manager-plugin/server';
import type {
  TaskInstance,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import {
  MOBILE_SESSIONS_RECONCILE_HOURS,
  MOBILE_SESSIONS_RECONCILE_INTERVAL_MINUTES,
  sessionsSummariesEarliest,
  type SessionsRetention,
  type SessionsSettings,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { esqlMaxRows } from './esql_max_rows';
import {
  getSessionsIndices,
  oldestSessionsWeek,
  putSessionsIndexTemplate,
  sessionsIndexTemplateExists,
} from './sessions_index';
import { withKibanaUrl, type SessionsPlatform } from './sessions_platforms';
import { getSessionsTask, taskNeedsSetUp } from './sessions_status';
import {
  floorToBucket,
  isHourlyProbeDue,
  isRecentProbeDue,
  mergeBucketCounts,
  pruneBucketCounts,
  reconcileDirtyBuckets,
  reconcileRecentBuckets,
  type BucketReconcileState,
} from './reconcile_buckets';
import {
  INITIAL_WINDOW_MS,
  summarizeSessions,
  syncWatermark,
  type SummarizeSessionsResult,
} from './summarize_sessions';

const HOUR_MS = 60 * 60 * 1000;

/** No window starts after this much of a run, so it ends well before its timeout. */
const RUN_BUDGET_MS = 45 * 1000;
/**
 * A window stops between rounds of summary queries after this, a minute before the task's timeout:
 * Task Manager drops the result of a run that outlasts it, so the next run would retry the same
 * window without end.
 */
const RUN_TIME_LIMIT_MS = 4 * 60 * 1000;

/**
 * A run this long makes the next ones skip the work that only reflects late events sooner: the
 * 10-minute probe, and waiting for Elasticsearch to refresh what they write. The hourly probe
 * still runs with what a run has left, so late events are reflected within the hour. They go back
 * to it once a run takes no longer than `FAST_RUN_MS`, so runs near the line don't switch back and
 * forth.
 */
export const SLOW_RUN_MS = 30 * 1000;
export const FAST_RUN_MS = 15 * 1000;

/** The expired summaries are deleted at most this often, not on every run. */

export const RECONCILE_INTERVAL_MS = MOBILE_SESSIONS_RECONCILE_INTERVAL_MINUTES * 60 * 1000;
export const RECONCILE_MS = MOBILE_SESSIONS_RECONCILE_HOURS * 60 * 60 * 1000;

export const NO_API_KEY_MESSAGE =
  'The task has no API key, so it cannot read events. Enable sessions again to grant one.';

const stateSchemaV1 = schema.object({
  /** Version of the summaries the checkpoint is for; another version rebuilds them all. */
  version: schema.maybe(schema.number()),
  /** Every event before it is summarized. */
  checkpoint: schema.maybe(schema.nullable(schema.string())),
  /** Size of the next window of events, which grows and shrinks with the sessions in it. */
  windowMs: schema.maybe(schema.number()),
  /** True once the summaries reached the sync delay since the last rebuild began. */
  caughtUp: schema.maybe(schema.boolean()),
  lastRunAt: schema.maybe(schema.nullable(schema.string())),
  lastSuccessAt: schema.maybe(schema.nullable(schema.string())),
  lastError: schema.maybe(
    schema.nullable(schema.object({ message: schema.string(), at: schema.string() }))
  ),
  /** True when Elasticsearch rejected the task's API key, so it was invalidated or expired. */
  apiKeyInvalid: schema.maybe(schema.boolean()),
  /**
   * The id of the key Elasticsearch rejected, when the request tells it, so a key granted since
   * by enabling sessions again isn't taken for invalid while a run of the old one finishes.
   */
  failedApiKeyId: schema.maybe(schema.nullable(schema.string())),
  /**
   * When the oldest week the run still has starts, or `null` before any is written. Readers bound
   * the range the summaries can answer by it, leaving what the weeks no longer hold to the events.
   */
  summariesFrom: schema.maybe(schema.nullable(schema.string())),
  /**
   * When a run last wrote a session summary, or `null` before any did: until then every run also
   * summarizes the events inside the sync delay, so the first sessions show up without waiting for
   * it. The app lists the sessions again when it changes.
   */
  lastWriteAt: schema.maybe(schema.nullable(schema.string())),
  /**
   * The first event the first run, the last rebuild, or the last run that skipped ahead of a stale
   * checkpoint summarized. Readers use it to tell where the summaries really start, because those
   * runs begin mid-week, at the lookback.
   */
  summarizedFrom: schema.maybe(schema.nullable(schema.string())),
});

/** The state of a platform's task that rebuilds its recent sessions, as the mobile one does. */
const reconcilingStateSchemaV1 = stateSchemaV1.extends({
  /** The pass under way has summarized every event from its start up to here. */
  reconcileFrom: schema.maybe(schema.nullable(schema.string())),
  /** Where the pass under way ends: the checkpoint when it started. */
  reconcileUntil: schema.maybe(schema.nullable(schema.string())),
  reconcileWindowMs: schema.maybe(schema.number()),
  lastReconcileStartedAt: schema.maybe(schema.nullable(schema.string())),
});

const bucketReconcileFields = {
  /** Observed raw event counts per fixed bucket start (epoch ms), pruned to the horizon. */
  bucketCounts: schema.maybe(schema.recordOf(schema.string(), schema.number())),
  /** Oldest bucket boundary from which regular-pass counts have been accumulated. */
  bucketTrackedFrom: schema.maybe(schema.nullable(schema.string())),
  lastReconcileProbeAt: schema.maybe(schema.nullable(schema.string())),
  /** When the recent probe, over the newest buckets, last ran. */
  lastRecentProbeAt: schema.maybe(schema.nullable(schema.string())),
  /** How long the last run took. */
  lastRunMs: schema.maybe(schema.number()),
  /** True while runs are slow, from `SLOW_RUN_MS` until one takes no longer than `FAST_RUN_MS`. */
  slowRuns: schema.maybe(schema.boolean()),
};

/** The state of a platform's task that probes bucket event counts for late arrivals. */
const bucketReconcileStateSchemaV1 = stateSchemaV1.extends(bucketReconcileFields);

const allTaskStateSchemaV1 = reconcilingStateSchemaV1.extends(bucketReconcileFields);

/** A task's state across platforms. */
export type SessionsTaskState = TypeOf<typeof allTaskStateSchemaV1>;
type ReconcileState = Pick<
  SessionsTaskState,
  'reconcileFrom' | 'reconcileUntil' | 'reconcileWindowMs' | 'lastReconcileStartedAt'
>;

export interface RunSessionsTaskParams {
  platform: SessionsPlatform;
  state: SessionsTaskState;
  /** The task's API key, or `undefined` when it has none. */
  esClient: ElasticsearchClient | undefined;
  /** The id of that key, when its request tells it. */
  apiKeyId: string | null;
  internalClient: ElasticsearchClient;
  signal: AbortSignal;
  logger: Logger;
  now: number;
  concurrency: number;
  /** Bounds how far back the run summarizes: retention deletes whatever is older. */
  retention: SessionsRetention;
}

const API_KEY_ID = /^[\w-]{1,128}$/;

/**
 * The id of the Elasticsearch API key a task's request authenticates with: Task Manager sends it
 * as `ApiKey base64(id:key)`. `null` for any other credential, such as a UIAM key, whose raw
 * secret has no id to decode.
 */
export const apiKeyIdOf = (request: KibanaRequest): string | null => {
  const header = HTTPAuthorizationHeader.parseFromRequest(request);
  if (header?.scheme.toLowerCase() !== 'apikey') {
    return null;
  }
  const { id, secret } = decodeStoredApiKey(header.credentials);
  return secret && API_KEY_ID.test(id) ? id : null;
};

const logErrorChange = (
  logger: Logger,
  platform: SessionsPlatform,
  previous: SessionsTaskState,
  message: string
) => {
  if (previous.lastError?.message !== message) {
    logger.warn(`Summarizing ${platform.label} failed: ${message}`);
  }
};

/**
 * Why a run of this Kibana stands down: the summaries belong to a newer version, which owns the
 * index and its template.
 */
export const newerVersionMessage = (version: number, currentVersion: number) =>
  `The session summaries are version ${version}, newer than this Kibana builds (version ${currentVersion}), so it left them to the nodes that can.`;

const reconcileStateOf = ({
  reconcileFrom,
  reconcileUntil,
  reconcileWindowMs,
  lastReconcileStartedAt,
}: SessionsTaskState): ReconcileState => ({
  reconcileFrom,
  reconcileUntil,
  reconcileWindowMs,
  lastReconcileStartedAt,
});

interface ReconcilePass {
  from: string;
  until: string;
  windowMs: number;
  startedAt: string;
}

/**
 * The pass that rebuilds the recent sessions to run now: the one under way, or a new one over the
 * `RECONCILE_MS` before the checkpoint once the last one started `RECONCILE_INTERVAL_MS` ago.
 */
export const reconcilePassOf = (
  state: ReconcileState,
  checkpoint: string,
  now: number
): ReconcilePass | null => {
  const { reconcileFrom, reconcileUntil, reconcileWindowMs, lastReconcileStartedAt } = state;
  if (reconcileFrom && reconcileUntil) {
    return {
      from: reconcileFrom,
      until: reconcileUntil,
      windowMs: reconcileWindowMs ?? INITIAL_WINDOW_MS,
      startedAt: lastReconcileStartedAt ?? new Date(now).toISOString(),
    };
  }
  if (lastReconcileStartedAt && now - Date.parse(lastReconcileStartedAt) < RECONCILE_INTERVAL_MS) {
    return null;
  }
  return {
    from: new Date(Date.parse(checkpoint) - RECONCILE_MS).toISOString(),
    until: checkpoint,
    windowMs: INITIAL_WINDOW_MS,
    startedAt: new Date(now).toISOString(),
  };
};

/** The state of the pass after a run of it: done once it reached its end. */
const afterReconcilePass = (
  pass: ReconcilePass,
  { checkpoint, windowMs, caughtUp }: SummarizeSessionsResult
): ReconcileState => ({
  reconcileFrom: caughtUp ? null : checkpoint,
  reconcileUntil: caughtUp ? null : pass.until,
  reconcileWindowMs: windowMs,
  lastReconcileStartedAt: pass.startedAt,
});

/**
 * One run: summarizes the sessions with new events, window by window, and runs again right away
 * while it hasn't caught up. Once caught up, a platform that reconciles then rebuilds its recent
 * sessions with the rest of the run's time. Failures are kept in the state rather than thrown, so
 * the next run retries from the same checkpoint and the status shows them.
 */
export const runSessionsTask = async ({
  platform,
  state,
  esClient,
  apiKeyId,
  internalClient,
  signal,
  logger,
  now,
  concurrency,
  retention,
}: RunSessionsTaskParams): Promise<{ state: SessionsTaskState; runAt?: Date }> => {
  const at = new Date(now).toISOString();
  if (!esClient) {
    logErrorChange(logger, platform, state, NO_API_KEY_MESSAGE);
    return {
      state: { ...state, lastRunAt: at, lastError: { message: NO_API_KEY_MESSAGE, at } },
    };
  }

  // Set up by a newer Kibana (a rollback, or an older node during a rolling upgrade): the
  // summaries and the index template are that version's, so this node leaves them alone instead
  // of rebuilding them as its own, which would overwrite the template and restart the backfill
  // every time the task moved between them.
  if (state.version != null && state.version > platform.version) {
    const message = newerVersionMessage(state.version, platform.version);
    if (state.lastError?.message !== message) {
      logger.warn(message);
    }
    return { state: { ...state, lastRunAt: at, lastError: { message, at } } };
  }

  const started = Date.now();
  // A deleted index, or a new version, is rebuilt from the lookback, also after a failed run.
  let rebuild = state.version !== platform.version;
  let outcome: { state: SessionsTaskState; runAt?: Date };
  let summarizingFailed = false;
  let oldestWeek: number | null = null;
  try {
    // Elasticsearch creates a week's index on the first write to it, so the template has to be
    // in place before any of them, or that index takes dynamic mappings and nothing repairs them
    // until the next version. Put it while rebuilding, and whenever it is missing, which covers
    // one deleted by hand.
    if (rebuild || !(await sessionsIndexTemplateExists(internalClient, platform, signal))) {
      await putSessionsIndexTemplate(internalClient, platform, signal);
    }
    for (const companion of platform.companions) {
      if (rebuild || !(await sessionsIndexTemplateExists(internalClient, companion, signal))) {
        await putSessionsIndexTemplate(internalClient, companion, signal);
      }
    }
    const indices = await getSessionsIndices(esClient, platform, signal);
    // The weeks of this version are the only ones holding its summaries, so the oldest of them
    // answers both what readers may ask for and whether any are left; the listing also returns
    // other versions' weeks and anything else sharing the prefix.
    oldestWeek = oldestSessionsWeek(indices, platform.indexBase);
    // Elasticsearch creates a week on the first write to it, so a platform with no sessions at
    // all never has one and nothing has gone missing. Having had weeks and having none now has:
    // the checkpoint then stands for summaries that are no longer there. A single week going
    // missing is not a drop either, as retention takes weeks away by design. A companion's weeks
    // aren't checked: retention empties the crash groups of an app that stopped crashing.
    rebuild = rebuild || (oldestWeek === null && state.summariesFrom != null);
    // Summarizing an event that retention would delete as soon as it was written only makes work
    // for both tasks, and the week holding it would come straight back after every drop.
    const earliest = sessionsSummariesEarliest(retention, platform.rebuildHours * HOUR_MS, now);
    // Once a run: the setting only changes with the cluster, and every query of the run is
    // split against it.
    const maxRows = await esqlMaxRows(internalClient, signal);
    const lastWriteBefore = rebuild ? null : (state.lastWriteAt ?? null);
    const bucketConfig = platform.bucketReconcile;
    const trackBuckets = Boolean(bucketConfig && !rebuild && state.bucketTrackedFrom);
    // A platform that probes for late events also waits for a lagging ingest pipeline, up to a
    // point, so the regular pass doesn't pass events by before they land. Only near the events:
    // a run still catching up doesn't reach the sync delay anyway. Before the first session is
    // written the pass goes up to now (`reachNow`), so the watermark bounds only its checkpoint.
    // While runs are slow, they leave out what only reflects late events sooner.
    const slowRuns = Boolean(bucketConfig) && state.slowRuns === true;
    const watermark =
      bucketConfig && !rebuild && state.caughtUp === true
        ? await syncWatermark(esClient, platform.events, now, bucketConfig.maxIngestLagMs, signal)
        : undefined;
    const reachNow = lastWriteBefore === null;
    const result = await summarizeSessions({
      platform,
      esClient,
      signal,
      now,
      checkpoint: rebuild ? null : (state.checkpoint ?? null),
      earliest,
      windowMs: rebuild ? INITIAL_WINDOW_MS : (state.windowMs ?? INITIAL_WINDOW_MS),
      budgetMs: RUN_BUDGET_MS,
      timeLimitMs: RUN_TIME_LIMIT_MS,
      concurrency,
      logger,
      maxRows,
      // Until a first session is written, so it shows up within seconds of its events.
      reachNow,
      ...(trackBuckets && bucketConfig
        ? { bucketTracking: { bucketMs: bucketConfig.bucketMs, horizonMs: bucketConfig.horizonMs } }
        : {}),
      ...(watermark === undefined
        ? {}
        : reachNow
          ? { settledUntil: watermark }
          : { until: watermark }),
      // Not while runs are slow either: the wait adds to what makes them slow.
      ...(slowRuns ? { waitForRefreshAtEnd: false } : {}),
      // A probe later in the run diffs against what the pass writes inside its horizon, which
      // Elasticsearch shows only once it refreshes. Only in a run that may probe: the wait costs
      // about half a second a write. Not while runs are slow, which a wait on every write slows
      // further.
      ...(bucketConfig &&
      !rebuild &&
      !slowRuns &&
      state.caughtUp === true &&
      (isHourlyProbeDue(state, bucketConfig, now) || isRecentProbeDue(state, bucketConfig, now))
        ? { waitForRefreshAfter: now - bucketConfig.horizonMs }
        : {}),
    });

    // A rebuild, or a first run, writes the weeks it found missing, which readers may use now. Only
    // a refresh: failing to list them keeps the weeks found before, not the run's work.
    if (rebuild || oldestWeek === null) {
      try {
        oldestWeek = oldestSessionsWeek(
          await getSessionsIndices(esClient, platform, signal),
          platform.indexBase
        );
      } catch (error) {
        logger.debug(
          `Could not list the ${platform.label} weeks after the run: ${describeError(error)}`
        );
      }
    }

    const caughtUp = (!rebuild && state.caughtUp === true) || result.caughtUp;
    if (caughtUp && state.caughtUp !== true) {
      logger.info(`${platform.taskTitle} caught up with the events.`);
    }

    let reconcileState: ReconcileState = {};
    let bucketState: BucketReconcileState = {};
    let reconcileError: string | null = null;
    if (platform.reconcile) {
      // A rebuild reads every event anyway, so the first pass waits for the interval after it.
      reconcileState = rebuild
        ? {
            reconcileFrom: null,
            reconcileUntil: null,
            reconcileWindowMs: INITIAL_WINDOW_MS,
            lastReconcileStartedAt: at,
          }
        : reconcileStateOf(state);
      const pass = result.caughtUp ? reconcilePassOf(reconcileState, result.checkpoint, now) : null;
      const elapsed = Date.now() - started;
      if (pass && elapsed < RUN_BUDGET_MS) {
        // A failed pass leaves the regular one's progress in place, and is retried next run.
        try {
          reconcileState = afterReconcilePass(
            pass,
            await summarizeSessions({
              platform,
              esClient,
              signal,
              now,
              checkpoint: pass.from,
              earliest,
              until: Date.parse(pass.until),
              rebuildUntil: Date.parse(result.checkpoint),
              windowMs: pass.windowMs,
              budgetMs: RUN_BUDGET_MS - elapsed,
              timeLimitMs: RUN_TIME_LIMIT_MS - elapsed,
              concurrency,
              logger,
              maxRows,
            })
          );
        } catch (error) {
          reconcileError = describeError(error);
          reconcileState = {
            reconcileFrom: pass.from,
            reconcileUntil: pass.until,
            reconcileWindowMs: pass.windowMs,
            lastReconcileStartedAt: pass.startedAt,
          };
          logErrorChange(logger, platform, state, reconcileError);
        }
      }
    } else if (bucketConfig) {
      const checkpointMs = Date.parse(result.checkpoint);
      const horizonFromMs = floorToBucket(
        checkpointMs - bucketConfig.horizonMs,
        bucketConfig.bucketMs
      );
      bucketState =
        rebuild || !state.bucketTrackedFrom
          ? {
              bucketCounts: {},
              bucketTrackedFrom: null,
              lastReconcileProbeAt: null,
              lastRecentProbeAt: null,
            }
          : {
              bucketCounts: pruneBucketCounts(
                mergeBucketCounts(state.bucketCounts, result.observedBucketCounts ?? {}),
                horizonFromMs
              ),
              bucketTrackedFrom: state.bucketTrackedFrom,
              lastReconcileProbeAt: state.lastReconcileProbeAt ?? null,
              lastRecentProbeAt: state.lastRecentProbeAt ?? null,
            };
      const elapsed = Date.now() - started;
      if (result.caughtUp && elapsed < RUN_BUDGET_MS) {
        // One probe a run: the hourly one when due, or else the recent one when due and the run has
        // its budget left, also when the hourly one failed.
        let probed = false;
        try {
          const reconciled = await reconcileDirtyBuckets({
            platform,
            config: bucketConfig,
            state: bucketState,
            esClient,
            checkpointMs,
            now,
            budgetMs: RUN_BUDGET_MS - elapsed,
            timeLimitMs: RUN_TIME_LIMIT_MS - elapsed,
            concurrency,
            logger,
            maxRows,
            signal,
          });
          bucketState = reconciled.state;
          probed = reconciled.probed;
          // How often events arrive late enough to need this is not known yet; this says so.
          if (reconciled.dirtyBuckets > 0) {
            logger.info(
              `${platform.label}: the hourly probe found events arrived late in ${
                reconciled.dirtyBuckets
              } buckets; rebuilt ${reconciled.rebuiltSessions} sessions${
                reconciled.finished ? '' : ', the rest are left for the next run'
              }.`
            );
          }
        } catch (error) {
          reconcileError = describeError(error);
          logErrorChange(logger, platform, state, reconcileError);
        }
        if (
          !probed &&
          !slowRuns &&
          isRecentProbeDue(bucketState, bucketConfig, now) &&
          RUN_BUDGET_MS - (Date.now() - started) >= bucketConfig.recentBudgetMs
        ) {
          // The hourly probe covers whatever this one misses, so its failure is only a warning
          // and waits for its next turn instead of retrying every run.
          try {
            const recent = await reconcileRecentBuckets({
              platform,
              config: bucketConfig,
              state: bucketState,
              esClient,
              checkpointMs,
              now,
              budgetMs: bucketConfig.recentBudgetMs,
              concurrency,
              logger,
              maxRows,
              signal,
            });
            bucketState = recent.state;
            if (recent.dirtyBuckets > 0) {
              logger.debug(
                `${platform.label}: the recent probe found events arrived late in ${
                  recent.dirtyBuckets
                } buckets; rebuilt ${recent.rebuiltSessions} sessions${
                  recent.skippedBuckets > 0
                    ? `, left ${recent.skippedBuckets} too busy to diff to the hourly probe`
                    : ''
                }${recent.finished ? '' : ', stopped at its budget'}.`
              );
            }
          } catch (error) {
            bucketState = { ...bucketState, lastRecentProbeAt: at };
            logger.warn(
              `${platform.label}: the recent probe for late events failed, its buckets wait for the next probe: ${describeError(
                error
              )}`
            );
          }
        }
      }
    }

    if (state.lastError && !reconcileError) {
      logger.info(`Summarizing ${platform.label} works again.`);
    }
    // A checkpoint older than the earliest event to summarize is skipped ahead of, which leaves a
    // gap after the summaries before it, so they only hold every session from where this run began.
    const skippedAhead =
      state.checkpoint != null && Date.parse(result.from) > Date.parse(state.checkpoint);
    const runMs = Date.now() - started;
    const nextSlowRuns = slowRuns ? runMs > FAST_RUN_MS : runMs >= SLOW_RUN_MS;
    if (bucketConfig && nextSlowRuns !== slowRuns) {
      logger.info(
        nextSlowRuns
          ? `${platform.label}: a run took ${Math.round(
              runMs / 1000
            )}s, so runs skip the 10-minute probe for late events and the refresh waits until one takes ${
              FAST_RUN_MS / 1000
            }s or less; the hourly probe still runs.`
          : `${platform.label}: a run took ${Math.round(
              runMs / 1000
            )}s, so runs probe for late events every 10 minutes again.`
      );
    }
    outcome = {
      state: {
        version: platform.version,
        checkpoint: result.checkpoint,
        windowMs: result.windowMs,
        caughtUp,
        lastRunAt: at,
        lastSuccessAt: at,
        lastError: reconcileError ? { message: reconcileError, at } : null,
        apiKeyInvalid: false,
        failedApiKeyId: null,
        lastWriteAt: result.sessions > 0 ? at : lastWriteBefore,
        summarizedFrom:
          rebuild || !state.checkpoint || skippedAhead
            ? result.from
            : (state.summarizedFrom ?? null),
        ...reconcileState,
        ...bucketState,
        ...(bucketConfig ? { lastRunMs: runMs, slowRuns: nextSlowRuns } : {}),
      },
      // Behind: run again right away instead of waiting for the interval.
      ...(result.caughtUp ? {} : { runAt: new Date() }),
    };
  } catch (error) {
    summarizingFailed = true;
    const message = describeError(error);
    const unauthorized = isResponseError(error) && error.statusCode === 401;
    logErrorChange(logger, platform, state, message);
    outcome = {
      state: {
        ...state,
        // A rebuild that failed starts over: the next run finds the index it created.
        ...(rebuild
          ? {
              checkpoint: null,
              caughtUp: false,
              windowMs: INITIAL_WINDOW_MS,
              summarizedFrom: null,
              ...(platform.bucketReconcile
                ? {
                    bucketCounts: {},
                    bucketTrackedFrom: null,
                    lastReconcileProbeAt: null,
                    lastRecentProbeAt: null,
                  }
                : {}),
            }
          : {}),
        lastRunAt: at,
        lastError: { message, at },
        apiKeyInvalid: unauthorized,
        failedApiKeyId: unauthorized ? apiKeyId : null,
      },
    };
  }

  // What readers can ask the summaries for follows the weeks that are there, not the period that
  // should have left them: a period raised, or retention turned off, reaches no further than the
  // weeks already dropped, and grows back as new ones are written. A run that failed keeps what
  // the last one recorded, as it may not have listed the indices at all. The retention task runs
  // this one as soon as it drops a week, so the bound never names one that has gone.
  if (summarizingFailed) {
    return outcome;
  }
  return {
    ...outcome,
    state: {
      ...outcome.state,
      summariesFrom: oldestWeek === null ? null : new Date(oldestWeek).toISOString(),
    },
  };
};

/**
 * The run's result, with the configured interval when it differs from the task's: a changed
 * `frequency` then applies from the next run. Not while the task runs again right away.
 */
export const withConfiguredInterval = <State>(
  result: { state: State; runAt?: Date },
  scheduledInterval: string | undefined,
  frequency: string
) =>
  result.runAt || scheduledInterval === frequency
    ? result
    : { state: result.state, schedule: { interval: frequency } };

/**
 * Kibana memory a window's session ids hold, about: one hash range of 100,000 (6 MB) and the response
 * it came in, as a window queries a range only when it needs more.
 */
const MB_FOR_SESSION_IDS = 10;
/**
 * Kibana memory each summary query in flight holds, at most, about: a batch of 5,000 browser
 * sessions held 8 MB, and one whose rows reach 10,000, as applications share session ids, twice
 * that and the text of its response.
 */
const MB_PER_SUMMARY_QUERY = 20;
/** The most memory Task Manager budgets a task of each cost for, about. */
const TASK_COST_MB: ReadonlyArray<[TaskCost, number]> = [
  [TaskCost.Normal, 50],
  [TaskCost.Large, 100],
  [TaskCost.ExtraLarge, 250],
];

/**
 * What a run costs Task Manager, which budgets a node's capacity by it: the cheapest cost whose
 * memory covers a window's ids and the summary queries in flight. A concurrency of one or the
 * default of two is an ordinary task, and three or the maximum of four a large one. A companion's
 * rows are few and written page by page, so they add no cost. A task type's cost is fixed at
 * registration, so it follows kibana.yml's concurrency rather than one saved in the app.
 */
export const taskCostOf = (concurrency: number): TaskCost => {
  const mb = MB_FOR_SESSION_IDS + concurrency * MB_PER_SUMMARY_QUERY;
  return TASK_COST_MB.find(([, budget]) => mb <= budget)?.[0] ?? TaskCost.ExtraLarge;
};

/**
 * Registers the task that builds a platform's session summaries with ES|QL. It runs with the API
 * key Task Manager granted on behalf of the user who enabled sessions, never as the internal user,
 * so it only summarizes what that user can read. Only the index template is the internal user's.
 * It reads its settings at the start of every run, so settings saved in the app apply from the
 * next.
 */
export const registerSessionsTask = ({
  platform,
  core,
  logger,
  taskManager,
  configuredConcurrency,
  getSettings,
}: {
  platform: SessionsPlatform;
  core: CoreSetup;
  logger: Logger;
  taskManager: TaskManagerSetupContract;
  /** kibana.yml's concurrency, which sets the task's cost. */
  configuredConcurrency: number;
  /** The settings saved in the app over kibana.yml's; never fails. */
  getSettings: () => Promise<SessionsSettings>;
}): void => {
  const stateSchema = platform.reconcile
    ? reconcilingStateSchemaV1
    : platform.bucketReconcile
      ? bucketReconcileStateSchemaV1
      : stateSchemaV1;
  taskManager.registerTaskDefinitions({
    [platform.taskType]: {
      title: platform.taskTitle,
      description: platform.taskDescription,
      // A run starts no window after 45s and stops one after 4m; this only stops one stuck on a
      // query.
      timeout: '5m',
      cost: taskCostOf(configuredConcurrency),
      stateSchemaByVersion: { 1: { schema: stateSchema, up: (state) => state } },
      createTaskRunner: ({ taskInstance, signal, fakeRequest }) => ({
        run: async () => {
          const [coreStart] = await core.getStartServices();
          const { frequency, concurrency, retention } = await getSettings();
          const result = await runSessionsTask({
            platform: withKibanaUrl(platform, coreStart.http.basePath.publicBaseUrl),
            state: taskInstance.state,
            esClient: fakeRequest
              ? coreStart.elasticsearch.client.asScoped(fakeRequest).asCurrentUser
              : undefined,
            apiKeyId: fakeRequest ? apiKeyIdOf(fakeRequest) : null,
            internalClient: coreStart.elasticsearch.client.asInternalUser,
            signal,
            logger,
            now: Date.now(),
            concurrency,
            retention,
          });
          return withConfiguredInterval(result, taskInstance.schedule?.interval, frequency);
        },
      }),
    },
  });
};

/** A task the sessions schedule: its id, type and interval. */
export interface SessionsTaskDefinition {
  id: string;
  taskType: string;
  interval: string;
}

/** Creates a missing task with a key; one someone else created meanwhile is left as it is. */
const scheduleMissingTask = async (
  taskManager: TaskManagerStartContract,
  request: KibanaRequest,
  task: Omit<TaskInstance, 'id'> & { id: string }
): Promise<void> => {
  try {
    await taskManager.schedule(task, { request });
  } catch (error) {
    if (!SavedObjectsErrorHelpers.isConflictError(error)) {
      throw error;
    }
  }
};

/**
 * Sets a task up with an API key granted on behalf of `request`'s user. A missing task is created,
 * idempotently. An existing one gets a new key in place of its old one, keeping its state and so
 * its checkpoint, when `rotate`, or when its key no longer works and it isn't turned off: one that
 * works, or was given a working key meanwhile, is left as it is. Task Manager only replaces a key
 * a task has, so a task without one is removed and scheduled again with its state, then read back
 * to make sure it has a key.
 */
export const setUpSessionsTask = async ({
  taskManager,
  request,
  definition: { id, taskType, interval },
  rotate,
}: {
  taskManager: TaskManagerStartContract;
  request: KibanaRequest;
  definition: SessionsTaskDefinition;
  rotate: boolean;
}): Promise<void> => {
  const existing = await getSessionsTask(taskManager, { taskId: id });
  if (!existing) {
    await scheduleMissingTask(taskManager, request, {
      id,
      taskType,
      schedule: { interval },
      params: {},
      state: {},
    });
    return;
  }
  if (!rotate && !taskNeedsSetUp(existing)) {
    return;
  }
  if (!existing.userScope) {
    const { schedule, params, state, stateVersion, enabled } = existing;
    await taskManager.removeIfExists(id);
    await scheduleMissingTask(taskManager, request, {
      id,
      taskType,
      schedule: schedule ?? { interval },
      params,
      state,
      stateVersion,
      enabled,
    });
    const scheduled = await getSessionsTask(taskManager, { taskId: id });
    if (!scheduled?.userScope) {
      throw new Error(`The ${id} task has no API key after it was scheduled again.`);
    }
    return;
  }
  await taskManager.ensureScheduled(
    { id, taskType, schedule: { interval }, params: {}, state: {} },
    // Also while it runs: Task Manager otherwise skips a running task, keeping the old key.
    { request, regenerateApiKey: true, includeRunningTasks: true }
  );
};
