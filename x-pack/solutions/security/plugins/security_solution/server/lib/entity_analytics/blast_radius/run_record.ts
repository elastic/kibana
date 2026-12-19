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
import { appendFileSync, getSafePath, writeFile } from '@kbn/fs';
import type { RelationshipsSearch } from '@kbn/entity-store/server';
import type { SeedCompute, SeedReach, WalkHop } from '@kbn/graph-algorithms';
import type { WriteStep } from './write_blast_radius';

// Measurement only, for performance tests. Off unless blastRadius.runRecord is set, which writes
// files under <data path>/blast_radius, or the logger plugins.securitySolution.blastRadius.runRecord
// is at debug, which logs the same as lines starting "Blast radius run <run id>", for Elastic Cloud.
// Each hop is kept as a JSON line as it ends (<run id>.hops.log, or "hop: {…}"), so a run that dies
// shows where it ended, with its searches' took against their round trip in Kibana. At the end, the
// record (<run id>.json, or "record: {…}") holds the phase times with the CPU, event loop
// utilisation, garbage collection pauses and peak memory of each, the same for each step of the
// write-back, each crown jewel's compute times, relationships read by kind, peak memory, event loop
// delay, and each crown jewel's relationships read, entities by hops and top choke points, for the
// correctness check outside Kibana. The log gives each crown jewel a line of its own
// ("crown jewel: {…}"), so no line grows with their number.
// Removing it means deleting this file, the config key and its calls in the maintainer.

export type RunPhase = 'crownJewels' | 'walk' | 'compute' | 'writeBack';

interface Mark {
  readonly at: number;
  readonly cpu: NodeJS.CpuUsage;
  readonly elu: EventLoopUtilization;
}

export interface RunRecord {
  readonly hop: (hop: WalkHop) => void;
  /** Counts a page of relationships handed to the walk, by kind. */
  readonly page: (relationships: ReadonlyArray<{ readonly kind: string }>) => void;
  /** Counts a search the reader made, with its took and round trip. */
  readonly search: (search: RelationshipsSearch) => void;
  /** Keeps one crown jewel's compute times. */
  readonly seedComputed: (compute: SeedCompute) => void;
  /** Ends the walk at its last hop: what follows it, until the walk returns, is compute. */
  readonly endWalk: () => void;
  readonly endPhase: (phase: RunPhase) => void;
  /** Ends a step of the write-back (within writeBack, their total), begun where the last ended. */
  readonly endWriteStep: (step: WriteStep) => void;
  /** Writes or logs the record, and returns the path of the file it wrote. */
  readonly finish: (
    result: Record<string, unknown>,
    seeds?: readonly SeedReach[]
  ) => Promise<string | undefined>;
}

/** The folder under Kibana's data path. */
const VOLUME = 'blast_radius';
const MB = 1024 * 1024;
const SAMPLE_INTERVAL_MS = 1_000;
const TOP_CHOKE_POINTS = 5;

const megabytes = (bytes: number): number => Math.round(bytes / MB);
const milliseconds = (ms: number): number => Math.round(ms * 10) / 10;

interface PhaseUsage {
  gcCount: number;
  gcTotalMs: number;
  gcLongestMs: number;
  peakRss: number;
  peakHeap: number;
  peakArrayBuffers: number;
}
const emptyUsage = (): PhaseUsage => ({
  gcCount: 0,
  gcTotalMs: 0,
  gcLongestMs: 0,
  peakRss: 0,
  peakHeap: 0,
  peakArrayBuffers: 0,
});
const seconds = (ms: number): number => Math.round(ms) / 1000;

const mark = (): Mark => ({
  at: Date.now(),
  cpu: process.cpuUsage(),
  elu: performance.eventLoopUtilization(),
});

export const startRunRecord = ({
  runId,
  namespace,
  settings,
  toFile,
  logger,
}: {
  runId: string;
  namespace: string;
  settings: Record<string, number | boolean | string>;
  /** Writes the record under Kibana's data path. */
  toFile: boolean;
  /** Logs the record at debug. */
  logger?: Logger;
}): RunRecord => {
  const hopsName = `${runId}.hops.log`;
  const hopsFile = toFile ? getSafePath(hopsName, VOLUME).fullPath : undefined;
  const started = mark();
  const startRss = process.memoryUsage().rss;
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  // The longest delay in each phase and write step, to place a block in the run.
  const phaseDelay = monitorEventLoopDelay({ resolution: 20 });
  phaseDelay.enable();
  const stepDelay = monitorEventLoopDelay({ resolution: 20 });
  stepDelay.enable();
  const longestDelayMs = (histogram: IntervalHistogram): number => {
    const ms = milliseconds(histogram.max / 1e6);
    histogram.reset();
    return ms;
  };
  let peakRss = startRss;
  let peakHeap = process.memoryUsage().heapUsed;
  let peakArrayBuffers = process.memoryUsage().arrayBuffers;
  let usage = emptyUsage();
  const sample = () => {
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
    peakRss = Math.max(peakRss, rss);
    peakHeap = Math.max(peakHeap, heapUsed);
    peakArrayBuffers = Math.max(peakArrayBuffers, arrayBuffers);
    usage.peakRss = Math.max(usage.peakRss, rss);
    usage.peakHeap = Math.max(usage.peakHeap, heapUsed);
    usage.peakArrayBuffers = Math.max(usage.peakArrayBuffers, arrayBuffers);
  };
  const gc = new PerformanceObserver((entries) => {
    for (const { duration } of entries.getEntries()) {
      usage.gcCount++;
      usage.gcTotalMs += duration;
      usage.gcLongestMs = Math.max(usage.gcLongestMs, duration);
    }
  });
  gc.observe({ entryTypes: ['gc'] });
  const sampler = setInterval(sample, SAMPLE_INTERVAL_MS);
  sampler.unref();

  const phases: Array<Record<string, unknown>> = [];
  const writeSteps: Array<Record<string, unknown>> = [];
  let phaseStart = started;
  let stepStart = started;
  let lastHop: Mark | undefined;
  // The walk ends at its last hop, but closes after compute, so its delay is kept hop by hop.
  let walkDelayMaxMs = 0;
  let pages = 0;
  let searches = { requests: 0, tookMs: 0, roundTripMs: 0 };
  const relationshipsByKind: Record<string, number> = {};
  const seedComputes: SeedCompute[] = [];

  const timesOf = (name: string, start: Mark, end: Mark) => {
    const elu = performance.eventLoopUtilization(end.elu, start.elu);
    return {
      name,
      startedAt: new Date(start.at).toISOString(),
      endedAt: new Date(end.at).toISOString(),
      seconds: seconds(end.at - start.at),
      cpuUserSeconds: Math.round((end.cpu.user - start.cpu.user) / 1e3) / 1e3,
      cpuSystemSeconds: Math.round((end.cpu.system - start.cpu.system) / 1e3) / 1e3,
      eventLoopUtilization: Math.round(elu.utilization * 1000) / 1000,
    };
  };
  const closePhase = (name: RunPhase, end: Mark, eventLoopDelayMaxMs: number) => {
    phases.push({
      ...timesOf(name, phaseStart, end),
      gc: {
        count: usage.gcCount,
        totalMs: milliseconds(usage.gcTotalMs),
        longestMs: milliseconds(usage.gcLongestMs),
      },
      peakRssMB: megabytes(usage.peakRss),
      peakHeapMB: megabytes(usage.peakHeap),
      peakArrayBuffersMB: megabytes(usage.peakArrayBuffers),
      eventLoopDelayMaxMs,
    });
    stepDelay.reset();
    usage = emptyUsage();
    sample();
    phaseStart = end;
    stepStart = end;
  };

  return {
    hop: ({ hop, frontierSize, edgesRead }) => {
      sample();
      const hopStart = lastHop ?? phaseStart;
      lastHop = mark();
      const hopDelayMaxMs = longestDelayMs(phaseDelay);
      walkDelayMaxMs = Math.max(walkDelayMaxMs, hopDelayMaxMs);
      const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
      const line = JSON.stringify({
        at: new Date(lastHop.at).toISOString(),
        hop,
        elapsedSeconds: seconds(lastHop.at - started.at),
        seconds: seconds(lastHop.at - hopStart.at),
        frontierSize,
        pages,
        requests: searches.requests,
        searchTookSeconds: seconds(searches.tookMs),
        searchRoundTripSeconds: seconds(searches.roundTripMs),
        relationshipsRead: edgesRead,
        rssMB: megabytes(rss),
        heapMB: megabytes(heapUsed),
        arrayBuffersMB: megabytes(arrayBuffers),
        eventLoopDelayMaxMs: hopDelayMaxMs,
      });
      if (toFile) appendFileSync(hopsName, `${line}\n`, { volume: VOLUME });
      logger?.debug(`Blast radius run ${runId} hop: ${line}`);
      pages = 0;
      searches = { requests: 0, tookMs: 0, roundTripMs: 0 };
    },
    page: (relationships) => {
      pages++;
      for (const { kind } of relationships) {
        relationshipsByKind[kind] = (relationshipsByKind[kind] ?? 0) + 1;
      }
    },
    search: ({ tookMs, roundTripMs }) => {
      searches.requests++;
      searches.tookMs += tookMs;
      searches.roundTripMs += roundTripMs;
    },
    seedComputed: (compute) => {
      seedComputes.push(compute);
    },
    endWalk: () => closePhase('walk', lastHop ?? mark(), walkDelayMaxMs),
    endPhase: (phase) => {
      sample();
      closePhase(phase, mark(), longestDelayMs(phaseDelay));
    },
    endWriteStep: (step) => {
      sample();
      const end = mark();
      writeSteps.push({
        ...timesOf(step, stepStart, end),
        eventLoopDelayMaxMs: longestDelayMs(stepDelay),
      });
      stepStart = end;
    },
    finish: async (result, seeds) => {
      clearInterval(sampler);
      sample();
      delay.disable();
      phaseDelay.disable();
      stepDelay.disable();
      gc.disconnect();
      const computeSecondsOf = (c: SeedCompute) =>
        c.reachSeconds + c.dominatorsSeconds + c.chokePointsSeconds + c.nodeReachSeconds;
      const longestCompute = seedComputes.reduce<SeedCompute | undefined>(
        (longest, c) => (!longest || computeSecondsOf(c) > computeSecondsOf(longest) ? c : longest),
        undefined
      );
      const ended = Date.now();
      const head = {
        runId,
        namespace,
        startedAt: new Date(started.at).toISOString(),
        endedAt: new Date(ended).toISOString(),
        endToEndSeconds: seconds(ended - started.at),
        settings,
        nodeOptions: process.env.NODE_OPTIONS ?? '',
        ...result,
        phases,
        writeSteps,
        relationshipsByKind,
      };
      const longest = longestCompute && {
        ...longestCompute,
        seconds: Math.round(computeSecondsOf(longestCompute) * 1000) / 1000,
      };
      const tail = {
        memory: {
          startRssMB: megabytes(startRss),
          peakRssMB: megabytes(peakRss),
          peakHeapMB: megabytes(peakHeap),
          peakArrayBuffersMB: megabytes(peakArrayBuffers),
          // maxRSS is in kilobytes, and covers the process's whole life.
          processMaxRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
          heapLimitMB: megabytes(v8.getHeapStatistics().heap_size_limit),
        },
        eventLoopDelay: {
          p99Ms: Math.round(delay.percentile(99) / 1e4) / 100,
          maxMs: Math.round(delay.max / 1e4) / 100,
        },
        hopsFile,
      };
      const crownJewels = (seeds ?? []).map(
        ({ seedId, edgesRead, reachedByHops, chokePoints }) => ({
          id: seedId,
          relationshipsRead: edgesRead,
          reachedByHops,
          topChokeNodes: chokePoints.nodes.slice(0, TOP_CHOKE_POINTS),
          topChokeLinks: chokePoints.links.slice(0, TOP_CHOKE_POINTS),
        })
      );
      if (logger) {
        logger.debug(
          `Blast radius run ${runId} record: ${JSON.stringify({ ...head, compute: { longest }, ...tail })}`
        );
        const computeOf = new Map(seedComputes.map(({ seedId, ...times }) => [seedId, times]));
        for (const crownJewel of crownJewels) {
          logger.debug(
            `Blast radius run ${runId} crown jewel: ${JSON.stringify({
              ...crownJewel,
              compute: computeOf.get(crownJewel.id),
            })}`
          );
        }
      }
      if (!toFile) return undefined;
      const record = { ...head, compute: { longest, bySeed: seedComputes }, ...tail, crownJewels };
      const { path } = await writeFile(`${runId}.json`, `${JSON.stringify(record, null, 2)}\n`, {
        volume: VOLUME,
      });
      return path;
    },
  };
};
