/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/*
 * Runs in the watchdog worker thread: detects blocks from the main thread's heartbeat and writes
 * its log lines straight to stdout, because the main thread is blocked exactly when they matter.
 */

import Fs from 'node:fs/promises';
import Path from 'node:path';
import { getHeapStatistics } from 'node:v8';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { REPO_ROOT } from '@kbn/repo-info';
import type {
  EventLoopBlock,
  EventLoopBlockContexts,
  EventLoopBlockExecutionContext,
} from '@kbn/core-metrics-server';
import type { WorkerLogger } from '@kbn/core-threads-server-internal';
import { createWorkerLogger } from '@kbn/core-threads-server-internal';
import { WriteAdmission, profileSignature } from './admission';
import { BlockDetector, type DetectedBlock } from './block_detector';
import { BlockStats } from './block_stats';
import { ContextSampler } from './context_sampler';
import {
  ProfileCapture,
  createInspectorSession,
  type CpuProfile,
  type InspectorSession,
} from './profile_capture';
import { fileName, prepareProfile } from './profile_file';
import { summarizeProfile, type CallerSummary, type ProfileSummary } from './profile_summary';
import { PROFILING_DIR_MAX_LENGTH } from './sanitize';
import type {
  BlockLogMeta,
  CaptureStopReason,
  FileCounts,
  Phase,
  ProfileFileOutcome,
  ProfileLogMeta,
  ProfilingStats,
  StatsLogMeta,
  WatchdogWorkerData,
} from './types';
import {
  BLOCK_MESSAGE_KEY,
  MAX_LOGGED_CONTEXTS,
  POLL_INTERVAL_MS,
  Slot,
  WATCHDOG_WORKER_NAME,
  monotonicUs,
} from './constants';

export interface WatchdogWorkerDeps {
  logger: WorkerLogger;
  /** Monotonic clock in microseconds, the same clock the main thread stamps. */
  nowUs?: () => number;
  /** Wall-clock time in milliseconds, for the clock hours that profile file admission uses. */
  wallClockMs?: () => number;
  heapUsed?: () => number;
  createSession?: () => InspectorSession;
  /** Called with each block once it has ended; the worker entry posts it to the main thread. */
  onBlockEnded?: (block: EventLoopBlock) => void;
  /**
   * Repo root that profile locations are made relative to; defaults to `REPO_ROOT`. Not in
   * `workerData`: the worker resolves `REPO_ROOT` itself.
   */
  root?: string;
}

interface Capture {
  profiler: ProfileCapture;
  phase: Phase;
  blockStartedAt: number;
  requestedAt: number;
  /** Rejects when the profiler fails to start; the start handler counts and ends that capture. */
  started: Promise<void>;
  /** Set once the profiler is sampling: the main thread's cold start. */
  profilerStartMs?: number;
  /** Start of the capture time not yet added to the stats period's active time. */
  activeFrom: number;
  /** Set when the stop is requested. */
  stopReason?: CaptureStopReason;
  /** When the block ended (milliseconds); only set for `block_ended`. */
  blockEndedAt?: number;
  /** Largest heartbeat gap seen since a `block_ended` stop was requested. */
  stopHeartbeatGapMs: number;
}

const toMs = (us: number): number => Math.floor(us / 1000);
const blocks = (count: number): string => `${count} ${count === 1 ? 'block' : 'blocks'}`;
const noFiles = (): FileCounts => ({ written: 0, sameFrame: 0, hourLimit: 0, writeFailed: 0 });
const noCaptures = (): ProfilingStats => ({
  pastStartAfter: 0,
  profiled: 0,
  emptyTooLate: 0,
  captureFailed: 0,
  skippedCooldown: 0,
  profilingActiveMs: 0,
  maxStopHeartbeatGapMs: 0,
  files: noFiles(),
});
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Time from the first sample to the block's end (`block_ended`) or to the stop (`max_duration`). */
const sampledMs = ({ startTime, endTime, timeDeltas }: CpuProfile, untilUs = endTime): number =>
  timeDeltas?.length ? Math.max(0, toMs(untilUs - (startTime + timeDeltas[0]))) : 0;

const formatFrame = ({ name, location }: CallerSummary): string =>
  location === undefined ? name : `${name} (${location})`;

/**
 * Longest frame list in the capture message. The full lists are in `profile.frames` and
 * `profile.kibanaFrames`; the cap keeps the worst-case line within the logger's 4,094 bytes.
 */
export const MAX_MESSAGE_FRAMES_LENGTH = 600;
const MESSAGE_ELLIPSIS = '...';

const formatContext = ({ type, name, id }: EventLoopBlockExecutionContext): string =>
  `${type ?? ''}:${name ?? ''}:${id ?? ''}`;

/** Longest execution context in a block message; the full one is in the line's `contexts`. */
export const MAX_MESSAGE_CONTEXT_LENGTH = 200;

/** `; <n> of <m> samples in <type:name:id>`, for the context most samples found. */
const formatContexts = ({ samples, withoutContext, top }: EventLoopBlockContexts): string => {
  const [first] = top;
  if (!first || first.samples < withoutContext) {
    return `; ${withoutContext} of ${samples} samples outside any execution context`;
  }
  const context = formatContext(first.context);
  return `; ${first.samples} of ${samples} samples in ${
    context.length <= MAX_MESSAGE_CONTEXT_LENGTH
      ? context
      : `${context.slice(
          0,
          MAX_MESSAGE_CONTEXT_LENGTH - MESSAGE_ELLIPSIS.length
        )}${MESSAGE_ELLIPSIS}`
  }`;
};

/** `Top: <frames>. Kibana code: <frames with callers>`, cut with `...` past the cap. */
const formatFrameLists = ({ frames, kibanaFrames }: ProfileSummary): string => {
  const lists: string[] = [];
  if (frames.length > 0) {
    lists.push(
      `Top: ${frames.map((frame) => `${frame.percent}% ${formatFrame(frame)}`).join('; ')}`
    );
  }
  if (kibanaFrames.length > 0) {
    const entries = kibanaFrames.map(
      (frame) =>
        `${frame.percent}% ${[formatFrame(frame), ...frame.callers.map(formatFrame)].join(' <- ')}`
    );
    lists.push(`Kibana code: ${entries.join('; ')}`);
  }
  const text = lists.join('. ');
  return text.length <= MAX_MESSAGE_FRAMES_LENGTH
    ? text
    : `${text.slice(0, MAX_MESSAGE_FRAMES_LENGTH - MESSAGE_ELLIPSIS.length)}${MESSAGE_ELLIPSIS}`;
};

/** Starts detection; returns a function that stops it (for tests: the worker never stops itself). */
export const runWatchdogWorker = (
  { shared: sharedBuffer, thresholdsMs, statsIntervalMs, profiling }: WatchdogWorkerData,
  {
    logger,
    nowUs = monotonicUs,
    wallClockMs = Date.now,
    heapUsed = () => getHeapStatistics().used_heap_size,
    createSession = createInspectorSession,
    onBlockEnded,
    root = REPO_ROOT,
  }: WatchdogWorkerDeps
): (() => void) => {
  const shared = new BigInt64Array(sharedBuffer);
  const detector = new BlockDetector();
  const stats = new BlockStats(thresholdsMs, toMs(nowUs()));
  const admission = new WriteAdmission();
  let reportedDroppedLogLines = logger.getDroppedLogLineCount();
  let counts = noCaptures();
  /** Capture lines logged since the worker started, for the message's `#N`. */
  let captureNumber = 0;
  let capture: Capture | undefined;
  let lastCaptureEndedAt: number | undefined;
  /** Start of the last block profiled: one capture per block, however long it lasts. */
  let lastProfiledBlock: number | undefined;
  let cooldownSkippedBlock: number | undefined;
  /** Ending a capture's session at shutdown rejects its pending commands; that isn't a failure. */
  let stopped = false;
  /** One sampling failure is logged per stats period; the stats line counts the rest. */
  let samplingFailureLogged = false;
  const sampler = new ContextSampler({
    createSession,
    nowUs,
    // The heartbeat the block started at is still the last one: the main thread hasn't resumed.
    isBlocked: (blockStartedAt) =>
      toMs(Number(Atomics.load(shared, Slot.heartbeat))) <= blockStartedAt,
    onFailure: (error) => {
      if (stopped || samplingFailureLogged) {
        return;
      }
      samplingFailureLogged = true;
      logger.warn(
        `Failed to sample the execution context of an event loop block: ${errorMessage(error)}`,
        { tags: ['event-loop-watchdog'] }
      );
    },
  });

  /** Phase of a heartbeat: running once the main thread has marked it. */
  const phaseAt = (heartbeatUs: number): Phase => {
    const runningSince = Number(Atomics.load(shared, Slot.runningSince));
    return runningSince > 0 && heartbeatUs >= runningSince ? 'running' : 'starting';
  };

  const onBlock = (block: DetectedBlock, nowMs: number) => {
    const contexts = block.ongoing
      ? sampler.contexts(block.startedAt)
      : sampler.end(block.startedAt);
    // Measured back from now, so a wall-clock step can't shift it.
    const startedAtEpochMs = Date.now() - (nowMs - block.startedAt);
    // A block counts once, when it ends.
    if (!block.ongoing) {
      onBlockEnded?.({
        startedAt: startedAtEpochMs,
        blockedMs: block.blockedMs,
        phase: block.phase,
        ...(contexts ? { contexts } : {}),
      });
      stats.record(block);
      if (block.blockedMs >= profiling.startAfterMs[block.phase]) {
        counts.pastStartAfter++;
      }
      // A block can outlast the cooldown and be profiled after all.
      if (block.startedAt === cooldownSkippedBlock && block.startedAt !== lastProfiledBlock) {
        counts.skippedCooldown++;
      }
    }
    if (!block.report) {
      return;
    }
    const { blockedMs, phase, suppressedBlocks, ongoing } = block;
    logger.warn<BlockLogMeta>(
      `Event loop blocked for ~${blockedMs}ms${ongoing ? ' so far' : ''}${
        suppressedBlocks ? `; ${suppressedBlocks} rate-limited, not logged` : ''
      }${contexts ? formatContexts(contexts) : ''}`,
      {
        tags: ['event-loop-watchdog'],
        kibana: {
          event_loop_watchdog: {
            blockedMs,
            startedAt: new Date(startedAtEpochMs).toISOString(),
            phase,
            suppressedBlocks,
            ongoing,
            ...(contexts
              ? { contexts: { ...contexts, top: contexts.top.slice(0, MAX_LOGGED_CONTEXTS) } }
              : {}),
          },
        },
      }
    );
  };

  /** Time since the last heartbeat; includes up to one heartbeat interval even when idle. */
  const heartbeatGapMs = (nowMs: number): number =>
    Math.max(0, nowMs - toMs(Number(Atomics.load(shared, Slot.heartbeat))));

  const endCapture = (current: Capture) => {
    current.profiler.dispose();
    if (capture === current) {
      capture = undefined;
      lastCaptureEndedAt = toMs(nowUs());
      counts.profilingActiveMs += lastCaptureEndedAt - current.activeFrom;
    }
  };

  const startCapture = (blockStartedAt: number, phase: Phase, nowMs: number) => {
    lastProfiledBlock = blockStartedAt;
    let profiler: ProfileCapture;
    try {
      profiler = new ProfileCapture(createSession);
    } catch (error) {
      lastCaptureEndedAt = nowMs;
      onStartFailed(error);
      return;
    }
    const current: Capture = {
      profiler,
      phase,
      blockStartedAt,
      requestedAt: nowMs,
      started: profiler.start(),
      activeFrom: nowMs,
      stopHeartbeatGapMs: 0,
    };
    capture = current;
    current.started.then(
      () => {
        current.profilerStartMs = toMs(nowUs()) - current.requestedAt;
      },
      (error) => {
        endCapture(current);
        onStartFailed(error);
      }
    );
  };

  const onStartFailed = (error: unknown) => {
    if (stopped) {
      return;
    }
    counts.captureFailed++;
    logger.warn(`Failed to start profiling an event loop block: ${errorMessage(error)}`, {
      tags: ['event-loop-watchdog'],
    });
  };

  const stopCapture = (
    current: Capture,
    stopReason: CaptureStopReason,
    blockedMs: number,
    blockEndedAt?: number
  ) => {
    current.stopReason = stopReason;
    current.blockEndedAt = blockEndedAt;
    current.started
      .then(
        () =>
          current.profiler.stop().then(
            (profile) => onProfile(current, profile, stopReason, blockedMs),
            (error) => {
              if (stopped) {
                return;
              }
              counts.captureFailed++;
              logger.error(
                `Failed to process an event loop block profile: ${errorMessage(error)}`,
                { tags: ['event-loop-watchdog'] }
              );
            }
          ),
        // A capture that failed to start was counted and ended by the start handler.
        () => undefined
      )
      .finally(() => endCapture(current));
  };

  const writeProfile = async (path: string, profile: CpuProfile) => {
    try {
      await Fs.writeFile(path, JSON.stringify(prepareProfile(profile, root)));
      counts.files.written++;
    } catch (error) {
      counts.files.writeFailed++;
      logger.error(`Failed to write an event loop block profile: ${errorMessage(error)}`, {
        tags: ['event-loop-watchdog'],
      });
    }
  };

  const onProfile = async (
    current: Capture,
    profile: CpuProfile,
    stopReason: CaptureStopReason,
    blockedMs: number
  ) => {
    const nowMs = toMs(nowUs());
    const { phase, blockStartedAt, requestedAt, profilerStartMs = 0, blockEndedAt } = current;
    // The profile's clock can be offset from the heartbeat clock, so anchor the block's end to the
    // first sample, taken once the start resolved. Not to `endTime`: native work right after the
    // block delays `Profiler.stop`. For `max_duration`, the block is still going at the stop.
    const inBlockUntilUs =
      stopReason === 'block_ended' && blockEndedAt !== undefined
        ? profile.startTime +
          (profile.timeDeltas?.[0] ?? 0) +
          (blockEndedAt - (requestedAt + profilerStartMs)) * 1000
        : undefined;
    let summary: ProfileSummary;
    try {
      summary = summarizeProfile(profile, { root, inBlockUntilUs });
    } catch (error) {
      counts.captureFailed++;
      logger.error(`Failed to summarise an event loop block profile: ${errorMessage(error)}`, {
        tags: ['event-loop-watchdog'],
      });
      return;
    }
    // Read after summarising while the profile is still held, so it includes both.
    const heap = heapUsed();
    if (summary.samples > 0) {
      counts.profiled++;
    } else {
      counts.emptyTooLate++;
    }
    const profiledAfterMs = requestedAt - blockStartedAt;
    const sampled = sampledMs(profile, inBlockUntilUs);
    const coverage = blockedMs > 0 ? Math.min(1, Math.round((sampled / blockedMs) * 100) / 100) : 0;
    // After a block ends, the stop and the profile's serialisation are main-thread work. A
    // max-duration stop happens during the block, so its gap is the block itself.
    let stopHeartbeatGapMs: number | undefined;
    if (stopReason === 'block_ended') {
      stopHeartbeatGapMs = Math.max(current.stopHeartbeatGapMs, heartbeatGapMs(nowMs));
      counts.maxStopHeartbeatGapMs = Math.max(counts.maxStopHeartbeatGapMs, stopHeartbeatGapMs);
    }
    const { diagnosticDir } = profiling;
    const file: ProfileFileOutcome =
      summary.samples === 0
        ? 'empty'
        : diagnosticDir === undefined
          ? 'no_directory'
          : admission.admit(profileSignature(summary), wallClockMs());
    let path: string | undefined;
    let name: string | undefined;
    if (diagnosticDir && file === 'admitted') {
      name = fileName(phase, blockedMs, new Date());
      path = Path.join(diagnosticDir, name);
    }
    if (file === 'same_frame') {
      counts.files.sameFrame++;
    }
    if (file === 'hour_limit') {
      counts.files.hourLimit++;
    }
    captureNumber++;
    const frameLists = formatFrameLists(summary);
    // Log levels chosen specifically to indicate if a profile was admitted for file output: warn if
    // admitted for file output, otherwise use info.
    logger[file === 'admitted' ? 'warn' : 'info']<ProfileLogMeta>(
      `Event loop block profile #${captureNumber}: block ~${blockedMs}ms${
        stopReason === 'block_ended' ? '' : ' so far'
      } (profiled after ~${profiledAfterMs}ms, profiler start took ~${profilerStartMs}ms), ${
        summary.samples
      } samples; stopped: ${stopReason}.${name ? ` Writing ${name}.` : ''}${
        frameLists ? ` ${frameLists}` : ''
      }`,
      {
        tags: ['event-loop-watchdog'],
        kibana: {
          event_loop_watchdog: {
            profile: {
              phase,
              blockedMs,
              profiledAfterMs,
              profilerStartMs,
              sampledMs: sampled,
              coverage,
              captureDurationMs: nowMs - requestedAt,
              ...summary,
              nodes: profile.nodes.length,
              heapUsed: heap,
              stopReason,
              file,
              ...(stopHeartbeatGapMs === undefined ? {} : { stopHeartbeatGapMs }),
            },
          },
        },
      }
    );
    if (path) {
      await writeProfile(path, profile);
    }
  };

  /** Starts or stops a capture after each poll; `ended` is the block this poll saw end. */
  const updateCapture = (nowMs: number, ended: DetectedBlock | undefined) => {
    const block = detector.current;
    // A profiling flag change doesn't stop a running capture or its write. The slot only gates
    // starting one.
    if (capture) {
      if (capture.stopReason) {
        return;
      }
      if (block?.startedAt !== capture.blockStartedAt) {
        // Only the block this capture belongs to can have ended since the last poll.
        stopCapture(
          capture,
          'block_ended',
          ended?.blockedMs ?? nowMs - capture.blockStartedAt,
          ended?.endedAt ?? nowMs
        );
      } else if (nowMs - capture.requestedAt >= profiling.maxDurationMs[capture.phase]) {
        // Still blocked: keep what was sampled so far.
        stopCapture(capture, 'max_duration', nowMs - capture.blockStartedAt);
      }
      return;
    }
    const profilingOn = Atomics.load(shared, Slot.profiling) === 1n;
    if (
      !profilingOn ||
      !block ||
      block.startedAt === lastProfiledBlock ||
      nowMs - block.startedAt < profiling.startAfterMs[block.phase]
    ) {
      return;
    }
    if (
      lastCaptureEndedAt !== undefined &&
      nowMs - lastCaptureEndedAt < profiling.cooldownMs[block.phase]
    ) {
      cooldownSkippedBlock = block.startedAt;
      return;
    }
    startCapture(block.startedAt, block.phase, nowMs);
  };

  const poll = () => {
    // Clock first: if the worker pauses between the two reads, a heartbeat stamped meanwhile is
    // newer than now, instead of looking stale and reading as a block.
    const nowMs = toMs(nowUs());
    const heartbeatUs = Number(Atomics.load(shared, Slot.heartbeat));
    // The threshold and the phase tag come from the same read.
    const phase = phaseAt(heartbeatUs);
    const block = detector.poll(nowMs, toMs(heartbeatUs), {
      thresholdMs: thresholdsMs[phase],
      phase,
    });
    if (block) {
      onBlock(block, nowMs);
    }
    const { current } = detector;
    // Read on every poll: the flag takes effect without restarting the worker. A block that is
    // being sampled when it turns off keeps the samples it has.
    if (current && Atomics.load(shared, Slot.contextSampling) === 1n) {
      sampler.sample(current.startedAt, nowMs);
    }
    if (capture?.stopReason === 'block_ended') {
      capture.stopHeartbeatGapMs = Math.max(capture.stopHeartbeatGapMs, heartbeatGapMs(nowMs));
    }
    updateCapture(nowMs, block && !block.ongoing ? block : undefined);
  };

  const writeStats = () => {
    const now = toMs(nowUs());
    // A capture still running splits its active time across the stats periods it spans.
    if (capture) {
      counts.profilingActiveMs += now - capture.activeFrom;
      capture.activeFrom = now;
    }
    const droppedBefore = logger.getDroppedLogLineCount();
    const snapshot = stats.snapshot(now);
    const profilingOn = Atomics.load(shared, Slot.profiling) === 1n;
    const { diagnosticDir } = profiling;
    const statsDir =
      profilingOn && diagnosticDir && diagnosticDir.length <= PROFILING_DIR_MAX_LENGTH
        ? diagnosticDir
        : undefined;
    logger.info<StatsLogMeta>(
      `Event loop watchdog stats for the last ${Math.round(snapshot.periodMs / 1000)}s: ${blocks(
        snapshot.starting.blocks
      )} while starting, ${blocks(snapshot.running.blocks)} while running`,
      {
        tags: ['event-loop-watchdog'],
        kibana: {
          event_loop_watchdog: {
            stats: {
              ...snapshot,
              heapUsed: heapUsed(),
              droppedLogLines: droppedBefore - reportedDroppedLogLines,
              profiling: {
                ...counts,
                diagnosticDir: statsDir,
              },
              contextSampling: sampler.stats,
            },
          },
        },
      }
    );
    // A lost stats log line keeps its counts for the next one, so the sums stay right.
    if (logger.getDroppedLogLineCount() === droppedBefore) {
      stats.reset(now);
      counts = noCaptures();
      sampler.resetStats();
      samplingFailureLogged = false;
      reportedDroppedLogLines = droppedBefore;
    }
  };

  // The poll interval is also what keeps this worker alive, so keep it referenced.
  const pollTimer = setInterval(poll, POLL_INTERVAL_MS);
  const statsTimer = setInterval(writeStats, statsIntervalMs);

  return () => {
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(statsTimer);
    sampler.release();
    if (capture) {
      endCapture(capture);
    }
  };
};

if (!isMainThread) {
  const { data } = workerData as { data: WatchdogWorkerData };
  runWatchdogWorker(data, {
    logger: createWorkerLogger(data.logging, WATCHDOG_WORKER_NAME),
    onBlockEnded: (block) => parentPort?.postMessage({ [BLOCK_MESSAGE_KEY]: block }),
  });
}
