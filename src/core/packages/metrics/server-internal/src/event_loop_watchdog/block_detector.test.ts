/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PollContext } from './block_detector';
import { BlockDetector } from './block_detector';

const running: PollContext = { thresholdMs: 200, phase: 'running' };

describe('BlockDetector', () => {
  it('returns the ended block with report: false when it lasts less than 5 seconds', () => {
    const detector = new BlockDetector();
    expect(detector.poll(150, 0, running)).toBeUndefined();
    expect(detector.poll(250, 0, running)).toBeUndefined();
    expect(detector.poll(900, 0, running)).toBeUndefined();
    expect(detector.poll(1000, 950, running)).toEqual({
      phase: 'running',
      startedAt: 0,
      endedAt: 950,
      blockedMs: 950,
      report: false,
      ongoing: false,
    });
    expect(detector.poll(1010, 1000, running)).toBeUndefined();
  });

  it('sets report to true for an ended block lasting at least 5 seconds', () => {
    const detector = new BlockDetector();
    detector.poll(300, 0, running);
    expect(detector.poll(4990, 4975, running)).toMatchObject({ blockedMs: 4975, report: false });
    detector.poll(5300, 5000, running);
    expect(detector.poll(10_010, 10_000, running)).toMatchObject({
      blockedMs: 5000,
      report: true,
      ongoing: false,
    });
  });

  it('reports a block past the logging threshold that ends between polls', () => {
    const detector = new BlockDetector();
    for (let now = 10; now <= 4985; now += 25) {
      expect(detector.poll(now, 0, running)).toBeUndefined();
    }
    expect(detector.poll(5010, 5005, running)).toMatchObject({
      blockedMs: 5005,
      report: true,
      ongoing: false,
    });
  });

  it('exposes the block in progress until it ends', () => {
    const detector = new BlockDetector();
    detector.poll(150, 0, running);
    expect(detector.current).toBeUndefined();
    detector.poll(250, 0, running);
    expect(detector.current).toEqual({ startedAt: 0, phase: 'running' });
    detector.poll(1000, 950, running);
    expect(detector.current).toBeUndefined();
  });

  it('treats a stale heartbeat of exactly the threshold as a block', () => {
    const detector = new BlockDetector();
    detector.poll(199, 0, running);
    expect(detector.poll(260, 250, running)).toBeUndefined();
    detector.poll(450, 250, running);
    expect(detector.poll(470, 460, running)).toMatchObject({ startedAt: 250, blockedMs: 210 });
  });

  it('judges each poll against the threshold passed with it', () => {
    const detector = new BlockDetector();
    detector.poll(500, 0, { thresholdMs: 1000, phase: 'running' });
    expect(detector.poll(510, 500, running)).toBeUndefined();

    detector.poll(1000, 500, { thresholdMs: 400, phase: 'running' });
    expect(detector.poll(1010, 1000, running)).toMatchObject({ blockedMs: 500 });
  });

  it('keeps the phase the block started in', () => {
    const detector = new BlockDetector();
    detector.poll(300, 0, { thresholdMs: 200, phase: 'starting' });
    detector.poll(600, 0, running);
    expect(detector.poll(700, 650, running)).toMatchObject({ phase: 'starting' });
  });

  it('does not start a block below the threshold of the current phase', () => {
    const detector = new BlockDetector();
    detector.poll(300, 0, { thresholdMs: 500, phase: 'starting' });
    expect(detector.poll(310, 300, running)).toBeUndefined();
  });

  describe('ongoing block', () => {
    it('is reported once it has lasted 5 s', () => {
      const detector = new BlockDetector();
      detector.poll(300, 0, running);
      expect(detector.poll(4975, 0, running)).toBeUndefined();
      expect(detector.poll(5000, 0, running)).toEqual({
        phase: 'running',
        startedAt: 0,
        endedAt: 5000,
        blockedMs: 5000,
        report: true,
        ongoing: true,
      });
      expect(detector.poll(5025, 0, running)).toBeUndefined();
    });

    it('is reported again every 3 s early on, then once a minute', () => {
      const detector = new BlockDetector();
      const reportedAt: number[] = [];
      for (let now = 25; now <= 80_000; now += 25) {
        const block = detector.poll(now, 0, running);
        if (block) {
          reportedAt.push(block.blockedMs);
        }
      }
      expect(reportedAt).toEqual([5000, 8000, 11000, 14000, 74000]);
    });

    it('is reported as soon as it is detected when the phase threshold is longer than 5 s', () => {
      const detector = new BlockDetector();
      expect(detector.poll(6000, 0, { thresholdMs: 6000, phase: 'running' })).toMatchObject({
        blockedMs: 6000,
        ongoing: true,
      });
    });
  });
});
