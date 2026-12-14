/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { startRunRecord, type RunRecord } from './run_record';

const PREFIX = 'Graph daily job run run-1 ';

const debugLogger = () => {
  const logger = loggingSystemMock.createLogger();
  logger.isLevelEnabled.mockImplementation((level) => level === 'debug');
  return logger;
};

/** The lines logged under one name, parsed. */
const linesOf = (logger: ReturnType<typeof debugLogger>, name: string) =>
  logger.debug.mock.calls
    .map(([message]) => String(message))
    .filter((message) => message.startsWith(`${PREFIX}${name}: `))
    .map((message) => JSON.parse(message.slice(`${PREFIX}${name}: `.length)));

const start = (logger = debugLogger()) => {
  const record = startRunRecord({
    runId: 'run-1',
    namespace: 'default',
    mode: 'passes',
    settings: { requestsInFlight: 4 },
    logger,
  });
  if (!record) throw new Error('the record was not started');
  return { logger, record };
};

/** A run with the graph left in Elasticsearch, cut down to one pass. */
const passesRun = (record: RunRecord) => {
  record.endStep('crownJewels', { kind: 'read', algorithms: ['A2', 'A3', 'A7'] });
  record.endPhase('crownJewels');
  record.search({ tookMs: 30, roundTripMs: 40 });
  record.hop({ hop: 1, frontierSize: 2, edgesRead: 3 });
  record.search({ tookMs: 10, roundTripMs: 40 });
  record.hop({ hop: 2, frontierSize: 5, edgesRead: 9 });
  record.endStep('walk', { kind: 'read', algorithms: ['A2', 'A3', 'A7'] });
  record.endPhase('walk');
  record.endStep('crown-jewel-walks', { kind: 'processing', algorithms: ['A2'] });
  record.endStep('fixes', { kind: 'processing', algorithms: ['A3', 'A7'] });
  record.endPhase('compute');
  record.search({ tookMs: 5, roundTripMs: 10 });
  record.endStep('pass-1', {
    kind: 'processing',
    algorithms: ['A4', 'A5', 'A6', 'A8'],
    readSeconds: 0,
    counts: { pass: 1, links: 9 },
  });
  record.endStep('peer-grouping', { kind: 'processing', algorithms: ['A6'] });
  record.endPhase('passes');
  record.endStep('writeDetails', { kind: 'write' });
  record.endStep('clearOlderRuns', { kind: 'write' });
  record.endStep('writeSummaries', { kind: 'write' });
  record.endPhase('writeBack');
};

describe('startRunRecord', () => {
  it('measures nothing unless the logger is at debug', () => {
    const logger = loggingSystemMock.createLogger();
    logger.isLevelEnabled.mockReturnValue(false);

    expect(
      startRunRecord({ runId: 'run-1', namespace: 'default', mode: 'memory', settings: {}, logger })
    ).toBeUndefined();
    expect(logger.debug).not.toHaveBeenCalled();
  });

  it("logs each hop as it ends, with Elasticsearch's share of its searches", () => {
    const { logger, record } = start();
    passesRun(record);

    expect(linesOf(logger, 'hop')).toMatchObject([
      {
        hop: 1,
        frontierSize: 2,
        relationshipsRead: 3,
        requests: 1,
        searchTookSeconds: 0.03,
        searchRoundTripSeconds: 0.04,
        elasticsearchShare: 0.75,
      },
      {
        hop: 2,
        frontierSize: 5,
        relationshipsRead: 9,
        requests: 1,
        searchTookSeconds: 0.01,
        searchRoundTripSeconds: 0.04,
        elasticsearchShare: 0.25,
      },
    ]);
  });

  it('logs each step as it ends, with its searches, its memory and what it counted', () => {
    const { logger, record } = start();
    passesRun(record);

    const steps = linesOf(logger, 'step');
    expect(steps.map(({ name }) => name)).toEqual([
      'crownJewels',
      'walk',
      'crown-jewel-walks',
      'fixes',
      'pass-1',
      'peer-grouping',
      'writeDetails',
      'clearOlderRuns',
      'writeSummaries',
    ]);
    // The walk's searches are the two hops' together.
    expect(steps[1]).toMatchObject({
      kind: 'read',
      algorithms: ['A2', 'A3', 'A7'],
      requests: 2,
      searchTookSeconds: 0.04,
      searchRoundTripSeconds: 0.08,
      elasticsearchShare: 0.5,
    });
    expect(steps[4]).toMatchObject({ kind: 'processing', pass: 1, links: 9, requests: 1 });
    // A step with no search says nothing of searches, and a step for every algorithm names them all.
    expect(steps[6]).not.toHaveProperty('requests');
    expect(steps[6].algorithms).toEqual(['A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8']);
    for (const step of steps) {
      expect(step).toEqual(
        expect.objectContaining({
          seconds: expect.any(Number),
          cpuUserSeconds: expect.any(Number),
          eventLoopUtilization: expect.any(Number),
          eventLoopDelayMaxMs: expect.any(Number),
          gc: {
            count: expect.any(Number),
            totalMs: expect.any(Number),
            longestMs: expect.any(Number),
          },
          peakRssMB: expect.any(Number),
          peakHeapMB: expect.any(Number),
          peakArrayBuffersMB: expect.any(Number),
          rssMB: expect.any(Number),
        })
      );
      expect(step.peakRssMB).toBeGreaterThan(0);
    }
  });

  it('ends with the phases, the write steps, the shares and the memory of the run', () => {
    const { logger, record } = start();
    passesRun(record);
    record.finish({ outcome: 'completed', entities: 9 }, { A3: 0.25 });

    expect(linesOf(logger, 'phase').map(({ name }) => name)).toEqual([
      'crownJewels',
      'walk',
      'compute',
      'passes',
      'writeBack',
    ]);
    const [summary] = linesOf(logger, 'record');
    expect(summary).toMatchObject({
      runId: 'run-1',
      namespace: 'default',
      mode: 'passes',
      settings: { requestsInFlight: 4 },
      outcome: 'completed',
      entities: 9,
      endToEndSeconds: expect.any(Number),
      seconds: {
        read: expect.any(Number),
        processing: expect.any(Number),
        write: expect.any(Number),
        other: expect.any(Number),
      },
      shares: {
        read: expect.any(Number),
        processing: expect.any(Number),
        write: expect.any(Number),
        other: expect.any(Number),
      },
      phases: [
        { name: 'crownJewels', steps: ['crownJewels'] },
        { name: 'walk', steps: ['walk'], requests: 2, elasticsearchShare: 0.5 },
        { name: 'compute', steps: ['crown-jewel-walks', 'fixes'] },
        { name: 'passes', steps: ['pass-1', 'peer-grouping'], requests: 1 },
        { name: 'writeBack', steps: ['writeDetails', 'clearOlderRuns', 'writeSummaries'] },
      ],
      writeSteps: [
        { name: 'writeDetails', phase: 'writeBack' },
        { name: 'clearOlderRuns', phase: 'writeBack' },
        { name: 'writeSummaries', phase: 'writeBack' },
      ],
      searches: { requests: 3, searchTookSeconds: 0.045, searchRoundTripSeconds: 0.09 },
      memory: {
        startRssMB: expect.any(Number),
        peakRssMB: expect.any(Number),
        peakHeapMB: expect.any(Number),
        peakArrayBuffersMB: expect.any(Number),
        processMaxRssMB: expect.any(Number),
        heapLimitMB: expect.any(Number),
      },
      eventLoopDelay: { p99Ms: expect.any(Number), maxMs: expect.any(Number) },
    });
    expect(summary.steps).toHaveLength(9);
    for (const phase of summary.phases) {
      expect(phase).toEqual(
        expect.objectContaining({
          seconds: expect.any(Number),
          share: expect.any(Number),
          readSeconds: expect.any(Number),
          processingSeconds: expect.any(Number),
          writeSeconds: expect.any(Number),
          peakRssMB: expect.any(Number),
          peakHeapMB: expect.any(Number),
          peakArrayBuffersMB: expect.any(Number),
        })
      );
    }
    expect(summary.memory.heapLimitMB).toBeGreaterThan(0);
    expect(summary.memory.peakRssMB).toBeGreaterThanOrEqual(summary.memory.startRssMB);
  });

  it('sums the steps by algorithm: its own, the ones it shares, and the ones all share', () => {
    const { logger, record } = start();
    passesRun(record);
    record.finish({ outcome: 'completed' }, { A3: 0.25 });

    const [{ algorithms }] = linesOf(logger, 'record');
    // The three write steps serve every algorithm.
    expect(algorithms.all).toMatchObject({ steps: 3 });
    // The walks back have a step of their own, and share the list of crown jewels and the walk.
    expect(algorithms.A2).toMatchObject({ ownSteps: 1, sharedSteps: 2, sharedWith: ['A3', 'A7'] });
    // The choke points have no step of their own: they are timed inside the fixes.
    expect(algorithms.A3).toMatchObject({
      ownSteps: 0,
      sharedSteps: 3,
      sharedWith: ['A2', 'A7'],
      reportedSeconds: 0.25,
    });
    expect(algorithms.A4).toMatchObject({
      ownSteps: 0,
      sharedSteps: 1,
      sharedWith: ['A5', 'A6', 'A8'],
    });
    // Peer groups share the pass and group on their own after it.
    expect(algorithms.A6).toMatchObject({ ownSteps: 1, sharedSteps: 1 });
    expect(algorithms.A6).not.toHaveProperty('reportedSeconds');
    expect(algorithms.A8.peakRssMB).toBeGreaterThan(0);
  });

  it("counts a read step's seconds as read, and a pass's wait apart from its work", async () => {
    const { logger, record } = start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    record.endStep('walk', { kind: 'read' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    record.endStep('pass-1', { kind: 'processing', readSeconds: 0.01 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    record.endStep('writeDetails', { kind: 'write' });
    record.endPhase('writeBack');
    record.finish({ outcome: 'completed' });

    const [walk, pass, write] = linesOf(logger, 'step');
    expect(walk.readSeconds).toBe(walk.seconds);
    expect(pass.readSeconds).toBe(0.01);
    expect(write.readSeconds).toBe(0);
    const [{ seconds, shares, endToEndSeconds }] = linesOf(logger, 'record');
    expect(seconds.read).toBeCloseTo(walk.seconds + 0.01, 3);
    expect(seconds.processing).toBeCloseTo(pass.seconds - 0.01, 3);
    expect(seconds.write).toBeCloseTo(write.seconds, 3);
    expect(walk.seconds).toBeGreaterThan(0);
    expect(endToEndSeconds).toBeGreaterThan(0);
    expect(shares.read + shares.processing + shares.write + shares.other).toBeCloseTo(1, 1);
  });

  it('puts the steps of a run that ended early in a phase of their own', () => {
    const { logger, record } = start();
    record.endStep('crownJewels', { kind: 'read', algorithms: ['A2', 'A3', 'A7'] });
    record.finish({ outcome: 'failed', error: 'boom' });

    const [summary] = linesOf(logger, 'record');
    expect(summary).toMatchObject({
      outcome: 'failed',
      error: 'boom',
      phases: [{ name: 'unfinished', steps: ['crownJewels'] }],
    });
  });
});
