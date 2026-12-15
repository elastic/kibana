/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  monitorEventLoopDelay,
  performance,
  PerformanceObserver,
  type EventLoopUtilization,
  type IntervalHistogram,
} from 'perf_hooks';
import v8 from 'v8';
import type { Logger } from '@kbn/core/server';
import type { WalkHop } from '@kbn/graph-algorithms';
import { readContainerMemory } from './memory_guard';

// Measurement only, for performance tests, under the names the blast radius run record uses where
// the two jobs do the same thing. It logs at info, so every run is measured unless the maintainer's
// logger is set above info. The lines start "Graph daily job run <run id>":
//   "hop: {…}"     each hop of the walk back from the crown jewels as it ends, with its searches'
//                  took against their round trip in Kibana;
//   "step: {…}"    each step as it ends, with its seconds, CPU, event loop utilisation, garbage
//                  collection pauses, peak memory, what Kibana's container had left and searches,
//                  and the algorithms (A2 to A8) it serves, so a run that dies shows where it
//                  ended and what it held;
//   "phase: {…}"   the same for each phase, with its seconds split into read, processing and write;
//   "record: {…}"  at the end: every phase with its share of the run, the read, processing and write
//                  shares, the write steps, the steps, the same by algorithm, and the run's memory.
// A step's time is read (waiting for Elasticsearch, with the parsing of what it returned),
// processing, or write. A pass over the graph is processing with the seconds it waited for its
// read told apart. Searches run several at a time, so their took and round trip are sums over
// requests and can pass the step's seconds: their ratio is Elasticsearch's share of the read.
// Removing it means deleting this file and its calls in the maintainer and the write.

/** The run's phases, in the order a run goes through the ones its mode has. */
export type RunPhase =
  | 'estimate'
  | 'crownJewels'
  | 'walk'
  | 'read'
  | 'compute'
  | 'writeCrownJewels'
  | 'passes'
  | 'writeBack';

/**
 * The steps of the write: every entity's document, the run's own document, and what an older run
 * left. The bounded mode writes the crown jewels' results first, in a step of their own.
 */
export type WriteStep = 'writeCrownJewels' | 'writeDetails' | 'writeSummaries' | 'clearOlderRuns';

export type StepKind = 'read' | 'processing' | 'write';

export const ALGORITHMS = ['A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'] as const;
export type Algorithm = (typeof ALGORITHMS)[number];

export interface StepDetails {
  readonly kind: StepKind;
  /** The algorithms the step serves. Every one when left out: the whole graph's read, the write. */
  readonly algorithms?: readonly Algorithm[];
  /** Seconds of a processing step spent waiting for its read: a pass over the graph. */
  readonly readSeconds?: number;
  /** What the step counted, kept as given. */
  readonly counts?: Readonly<Record<string, unknown>>;
}

/** One search a reader made: Elasticsearch's own time, and the request's round trip in Kibana. */
export interface SearchTimes {
  readonly tookMs: number;
  readonly roundTripMs: number;
}

export interface RunRecord {
  /** Counts a search a reader made, in the hop, step and phase it falls in. */
  readonly search: (search: SearchTimes) => void;
  /** Reads the process's memory now: called where the job holds the most. */
  readonly sample: () => void;
  /** Ends a hop of the walk, begun where the last hop or step ended. */
  readonly hop: (hop: WalkHop) => void;
  /** Ends a step, begun where the last step or phase ended. */
  readonly endStep: (name: string, details: StepDetails) => void;
  /** Ends a phase, begun where the last one ended, with the steps ended since. */
  readonly endPhase: (phase: RunPhase) => void;
  /**
   * Logs the record. `reportedSeconds` are seconds an algorithm timed for itself inside a step it
   * shares with another: the choke points (A3) inside the fixes' first round.
   */
  readonly finish: (
    result: Record<string, unknown>,
    reportedSeconds?: Partial<Record<Algorithm, number>>
  ) => void;
}

const MB = 1024 * 1024;
const SAMPLE_INTERVAL_MS = 1_000;

const megabytes = (bytes: number): number => Math.round(bytes / MB);
const milliseconds = (ms: number): number => Math.round(ms * 10) / 10;
const seconds = (ms: number): number => Math.round(ms) / 1000;
const thousandths = (value: number): number => Math.round(value * 1000) / 1000;

interface Mark {
  readonly at: number;
  readonly cpu: NodeJS.CpuUsage;
  readonly elu: EventLoopUtilization;
}

const mark = (): Mark => ({
  at: Date.now(),
  cpu: process.cpuUsage(),
  elu: performance.eventLoopUtilization(),
});

interface Usage {
  gcCount: number;
  gcTotalMs: number;
  gcLongestMs: number;
  peakRss: number;
  peakHeap: number;
  peakArrayBuffers: number;
}

const emptyUsage = (): Usage => ({
  gcCount: 0,
  gcTotalMs: 0,
  gcLongestMs: 0,
  peakRss: 0,
  peakHeap: 0,
  peakArrayBuffers: 0,
});

interface Searches {
  requests: number;
  tookMs: number;
  roundTripMs: number;
}

const noSearches = (): Searches => ({ requests: 0, tookMs: 0, roundTripMs: 0 });

/** A step or phase's searches, or nothing when it made none. */
const searchesOf = ({ requests, tookMs, roundTripMs }: Searches) =>
  requests === 0
    ? {}
    : {
        requests,
        searchTookSeconds: seconds(tookMs),
        searchRoundTripSeconds: seconds(roundTripMs),
        // Elasticsearch's share of the read: the rest is the network and parsing the response.
        elasticsearchShare: roundTripMs > 0 ? thousandths(tookMs / roundTripMs) : 0,
      };

const usageOf = (usage: Usage) => ({
  gc: {
    count: usage.gcCount,
    totalMs: milliseconds(usage.gcTotalMs),
    longestMs: milliseconds(usage.gcLongestMs),
  },
  peakRssMB: megabytes(usage.peakRss),
  peakHeapMB: megabytes(usage.peakHeap),
  peakArrayBuffersMB: megabytes(usage.peakArrayBuffers),
});

interface Step {
  readonly name: string;
  readonly kind: StepKind;
  readonly algorithms: readonly Algorithm[];
  readonly seconds: number;
  /** Seconds waiting for a read: all of a read step, a pass's wait, none of a write. */
  readonly readSeconds: number;
  readonly usage: Usage;
  readonly entry: Record<string, unknown>;
}

const secondsByKind = (steps: readonly Step[]) => {
  let read = 0;
  let processing = 0;
  let write = 0;
  for (const step of steps) {
    read += step.readSeconds;
    if (step.kind === 'processing') processing += step.seconds - step.readSeconds;
    if (step.kind === 'write') write += step.seconds;
  }
  return {
    readSeconds: thousandths(read),
    processingSeconds: thousandths(processing),
    writeSeconds: thousandths(write),
  };
};

const sum = (steps: readonly Step[]): number =>
  steps.reduce((total, step) => total + step.seconds, 0);

/**
 * Each algorithm's steps: the ones it has to itself, and the ones it shares with some of the
 * others, whose time can't be split between them. The steps every algorithm shares, the whole
 * graph's read and the write, are summed once under `all`.
 */
const byAlgorithm = (
  steps: readonly Step[],
  reportedSeconds: Partial<Record<Algorithm, number>>
) => {
  const forAll = steps.filter(({ algorithms }) => algorithms.length === ALGORITHMS.length);
  const result: Record<string, unknown> = {
    all: { steps: forAll.length, seconds: thousandths(sum(forAll)), ...secondsByKind(forAll) },
  };
  for (const algorithm of ALGORITHMS) {
    const mine = steps.filter(
      ({ algorithms }) => algorithms.length < ALGORITHMS.length && algorithms.includes(algorithm)
    );
    const own = mine.filter(({ algorithms }) => algorithms.length === 1);
    const shared = mine.filter(({ algorithms }) => algorithms.length > 1);
    const sharedWith = new Set(shared.flatMap(({ algorithms }) => algorithms));
    sharedWith.delete(algorithm);
    const peak = (of: (usage: Usage) => number) =>
      megabytes(mine.reduce((most, { usage }) => Math.max(most, of(usage)), 0));
    const reported = reportedSeconds[algorithm];
    result[algorithm] = {
      ownSteps: own.length,
      ownSeconds: thousandths(sum(own)),
      sharedSteps: shared.length,
      sharedSeconds: thousandths(sum(shared)),
      sharedWith: ALGORITHMS.filter((other) => sharedWith.has(other)),
      ...(reported !== undefined && { reportedSeconds: thousandths(reported) }),
      readSeconds: thousandths(mine.reduce((total, step) => total + step.readSeconds, 0)),
      peakRssMB: peak((usage) => usage.peakRss),
      peakHeapMB: peak((usage) => usage.peakHeap),
      peakArrayBuffersMB: peak((usage) => usage.peakArrayBuffers),
    };
  }
  return result;
};

/** The record of a run, or nothing when the logger is set above info: then nothing is measured. */
export const startRunRecord = ({
  runId,
  namespace,
  mode,
  settings,
  logger,
}: {
  runId: string;
  namespace: string;
  mode: string;
  settings: Readonly<Record<string, unknown>>;
  logger: Logger;
}): RunRecord | undefined => {
  if (!logger.isLevelEnabled('info')) return undefined;
  const log = (line: string, value: unknown): void =>
    logger.info(`Graph daily job run ${runId} ${line}: ${JSON.stringify(value)}`);

  const started = mark();
  const startRss = process.memoryUsage().rss;
  // The longest delay of the run, and in each phase, step and hop, to place a block in the run.
  const delays = {
    run: monitorEventLoopDelay({ resolution: 20 }),
    phase: monitorEventLoopDelay({ resolution: 20 }),
    step: monitorEventLoopDelay({ resolution: 20 }),
    hop: monitorEventLoopDelay({ resolution: 20 }),
  };
  for (const delay of Object.values(delays)) delay.enable();
  const longestDelayMs = (histogram: IntervalHistogram): number => {
    const ms = milliseconds(histogram.max / 1e6);
    histogram.reset();
    return ms;
  };

  const run = emptyUsage();
  let phaseUsage = emptyUsage();
  let stepUsage = emptyUsage();
  const sample = (): void => {
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
    for (const usage of [run, phaseUsage, stepUsage]) {
      usage.peakRss = Math.max(usage.peakRss, rss);
      usage.peakHeap = Math.max(usage.peakHeap, heapUsed);
      usage.peakArrayBuffers = Math.max(usage.peakArrayBuffers, arrayBuffers);
    }
  };
  sample();
  const gc = new PerformanceObserver((entries) => {
    for (const { duration } of entries.getEntries()) {
      for (const usage of [run, phaseUsage, stepUsage]) {
        usage.gcCount++;
        usage.gcTotalMs += duration;
        usage.gcLongestMs = Math.max(usage.gcLongestMs, duration);
      }
    }
  });
  gc.observe({ entryTypes: ['gc'] });
  const sampler = setInterval(sample, SAMPLE_INTERVAL_MS);
  sampler.unref();

  // What the container holding Kibana allows, holds and has left: it is the container that is
  // killed when a job holds too much, every process in it counted. Its usage counts the file
  // cache, which the kernel drops first, so what it has left is told with the cache taken off.
  let container = readContainerMemory();
  let leastAvailable = container.availableBytes;
  const memoryNow = () => {
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
    container = readContainerMemory();
    leastAvailable = Math.min(leastAvailable, container.availableBytes);
    return {
      rssMB: megabytes(rss),
      heapMB: megabytes(heapUsed),
      arrayBuffersMB: megabytes(arrayBuffers),
      availableMB: megabytes(container.availableBytes),
      containerUsageMB: megabytes(container.usageBytes),
      containerFileCacheMB: megabytes(container.fileCacheBytes),
    };
  };
  const timesOf = (start: Mark, end: Mark) => {
    const elu = performance.eventLoopUtilization(end.elu, start.elu);
    return {
      startedAt: new Date(start.at).toISOString(),
      endedAt: new Date(end.at).toISOString(),
      seconds: seconds(end.at - start.at),
      cpuUserSeconds: Math.round((end.cpu.user - start.cpu.user) / 1e3) / 1e3,
      cpuSystemSeconds: Math.round((end.cpu.system - start.cpu.system) / 1e3) / 1e3,
      eventLoopUtilization: thousandths(elu.utilization),
    };
  };

  const phases: Array<Record<string, unknown>> = [];
  const steps: Step[] = [];
  /** Steps ended since the last phase did: the phase they belong to isn't named until it ends. */
  let stepsOfPhase: Step[] = [];
  let phaseStart = started;
  let stepStart = started;
  let hopStart = started;
  const searches = {
    run: noSearches(),
    phase: noSearches(),
    step: noSearches(),
    hop: noSearches(),
  };

  const closePhase = (name: string, end: Mark): void => {
    const phase = {
      name,
      ...timesOf(phaseStart, end),
      ...secondsByKind(stepsOfPhase),
      ...usageOf(phaseUsage),
      eventLoopDelayMaxMs: longestDelayMs(delays.phase),
      ...searchesOf(searches.phase),
      steps: stepsOfPhase.map((step) => step.name),
    };
    for (const step of stepsOfPhase) step.entry.phase = name;
    phases.push(phase);
    log('phase', phase);
    stepsOfPhase = [];
    phaseUsage = emptyUsage();
    stepUsage = emptyUsage();
    searches.phase = noSearches();
    searches.step = noSearches();
    searches.hop = noSearches();
    delays.step.reset();
    delays.hop.reset();
    sample();
    phaseStart = end;
    stepStart = end;
    hopStart = end;
  };

  return {
    search: ({ tookMs, roundTripMs }) => {
      for (const counted of Object.values(searches)) {
        counted.requests++;
        counted.tookMs += tookMs;
        counted.roundTripMs += roundTripMs;
      }
    },
    sample,
    hop: ({ hop, frontierSize, edgesRead }) => {
      sample();
      const end = mark();
      log('hop', {
        at: new Date(end.at).toISOString(),
        hop,
        elapsedSeconds: seconds(end.at - started.at),
        seconds: seconds(end.at - hopStart.at),
        frontierSize,
        ...searchesOf(searches.hop),
        relationshipsRead: edgesRead,
        ...memoryNow(),
        eventLoopDelayMaxMs: longestDelayMs(delays.hop),
      });
      searches.hop = noSearches();
      hopStart = end;
    },
    endStep: (name, { kind, algorithms = ALGORITHMS, readSeconds, counts }) => {
      sample();
      const end = mark();
      const times = timesOf(stepStart, end);
      const waited =
        kind === 'read' ? times.seconds : kind === 'processing' ? (readSeconds ?? 0) : 0;
      const entry = {
        name,
        kind,
        algorithms,
        ...times,
        readSeconds: thousandths(waited),
        ...usageOf(stepUsage),
        eventLoopDelayMaxMs: longestDelayMs(delays.step),
        ...searchesOf(searches.step),
        ...memoryNow(),
        ...counts,
      };
      const step = {
        name,
        kind,
        algorithms,
        seconds: times.seconds,
        readSeconds: waited,
        usage: stepUsage,
        entry,
      };
      steps.push(step);
      stepsOfPhase.push(step);
      log('step', entry);
      stepUsage = emptyUsage();
      searches.step = noSearches();
      searches.hop = noSearches();
      delays.hop.reset();
      sample();
      stepStart = end;
      hopStart = end;
    },
    endPhase: (phase) => {
      sample();
      closePhase(phase, mark());
    },
    finish: (result, reportedSeconds = {}) => {
      clearInterval(sampler);
      sample();
      container = readContainerMemory();
      leastAvailable = Math.min(leastAvailable, container.availableBytes);
      const end = mark();
      // A run that ended early leaves its last steps in no phase.
      if (stepsOfPhase.length > 0) closePhase('unfinished', end);
      for (const delay of Object.values(delays)) delay.disable();
      gc.disconnect();
      const endToEndSeconds = seconds(end.at - started.at);
      const share = (of: number): number =>
        endToEndSeconds > 0 ? thousandths(of / endToEndSeconds) : 0;
      const { readSeconds, processingSeconds, writeSeconds } = secondsByKind(steps);
      const otherSeconds = thousandths(
        Math.max(0, endToEndSeconds - readSeconds - processingSeconds - writeSeconds)
      );
      log('record', {
        runId,
        namespace,
        mode,
        startedAt: new Date(started.at).toISOString(),
        endedAt: new Date(end.at).toISOString(),
        endToEndSeconds,
        settings,
        nodeOptions: process.env.NODE_OPTIONS ?? '',
        ...result,
        // What the run's time went to. `other` is time in no step: between the steps.
        seconds: {
          read: readSeconds,
          processing: processingSeconds,
          write: writeSeconds,
          other: otherSeconds,
        },
        shares: {
          read: share(readSeconds),
          processing: share(processingSeconds),
          write: share(writeSeconds),
          other: share(otherSeconds),
        },
        phases: phases.map((phase) => ({ ...phase, share: share(phase.seconds as number) })),
        writeSteps: steps.filter(({ kind }) => kind === 'write').map(({ entry }) => entry),
        steps: steps.map(({ entry }) => entry),
        algorithms: byAlgorithm(steps, reportedSeconds),
        searches: searchesOf(searches.run),
        memory: {
          startRssMB: megabytes(startRss),
          peakRssMB: megabytes(run.peakRss),
          peakHeapMB: megabytes(run.peakHeap),
          peakArrayBuffersMB: megabytes(run.peakArrayBuffers),
          // maxRSS is in kilobytes, and covers the process's whole life.
          processMaxRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
          heapLimitMB: megabytes(v8.getHeapStatistics().heap_size_limit),
          containerLimitMB: megabytes(container.limitBytes),
          // The least seen at a hop's or a step's end, not between them.
          leastAvailableMB: megabytes(leastAvailable),
          // The container as the run ends: where its figures come from, and its own breakdown.
          container: {
            source: container.source,
            usageMB: megabytes(container.usageBytes),
            fileCacheMB: megabytes(container.fileCacheBytes),
            ...(container.stat && {
              statMB: Object.fromEntries(
                Object.entries(container.stat).map(([name, bytes]) => [name, megabytes(bytes)])
              ),
            }),
          },
        },
        gc: usageOf(run).gc,
        eventLoopDelay: {
          p99Ms: Math.round(delays.run.percentile(99) / 1e4) / 100,
          maxMs: Math.round(delays.run.max / 1e4) / 100,
        },
      });
    },
  };
};
