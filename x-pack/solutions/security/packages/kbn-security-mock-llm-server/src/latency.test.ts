/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sampleLatencyMs, splitStreamDelay } from './latency';
import { createRandomSource } from './random';

const percentile = (values: number[], share: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(share * (sorted.length - 1))];
};

describe('sampleLatencyMs', () => {
  it('returns 0 when no latency is configured', () => {
    expect(sampleLatencyMs({ p50Ms: 0, p95Ms: 0 }, createRandomSource(1))).toBe(0);
  });

  it('returns a fixed delay when p95 equals p50', () => {
    expect(sampleLatencyMs({ p50Ms: 250, p95Ms: 250 }, createRandomSource(1))).toBe(250);
  });

  it('matches the configured p50 and p95 over many samples', () => {
    const random = createRandomSource(7);
    const samples = Array.from({ length: 20_000 }, () =>
      sampleLatencyMs({ p50Ms: 2_000, p95Ms: 8_000 }, random)
    );

    expect(percentile(samples, 0.5)).toBeGreaterThan(1_850);
    expect(percentile(samples, 0.5)).toBeLessThan(2_150);
    expect(percentile(samples, 0.95)).toBeGreaterThan(7_300);
    expect(percentile(samples, 0.95)).toBeLessThan(8_700);
    expect(Math.max(...samples)).toBeLessThanOrEqual(32_000);
  });
});

describe('splitStreamDelay', () => {
  it('spends the whole delay across the first chunk and the gaps between chunks', () => {
    const { firstChunkDelayMs, chunkDelayMs } = splitStreamDelay(1_000, 5);

    expect(firstChunkDelayMs).toBe(300);
    expect(firstChunkDelayMs + chunkDelayMs * 4).toBe(1_000);
  });

  it('spends the whole delay before a single chunk', () => {
    expect(splitStreamDelay(1_000, 1)).toEqual({ firstChunkDelayMs: 1_000, chunkDelayMs: 0 });
  });
});
