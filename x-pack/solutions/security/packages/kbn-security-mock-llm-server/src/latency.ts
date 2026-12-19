/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RandomSource } from './types';

export interface LatencyConfig {
  /** Median response time in milliseconds. */
  p50Ms: number;
  /** 95th percentile response time in milliseconds. Equal to `p50Ms` for a fixed delay. */
  p95Ms: number;
  /** Upper bound for a single delay, so the long tail cannot exceed client timeouts. */
  maxMs?: number;
}

// The 95th percentile of the standard normal distribution.
const Z_95 = 1.6448536269514722;

const sampleStandardNormal = (random: RandomSource): number => {
  // Box-Muller; `1 - random()` keeps the logarithm away from 0.
  const u1 = 1 - random();
  const u2 = random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
};

/**
 * Samples a delay from a log-normal distribution fitted to the median and 95th percentile, the
 * long-tailed shape LLM response times have in practice.
 */
export const sampleLatencyMs = (
  { p50Ms, p95Ms, maxMs }: LatencyConfig,
  random: RandomSource
): number => {
  if (p50Ms <= 0) {
    return 0;
  }
  if (p95Ms <= p50Ms) {
    return p50Ms;
  }
  const mu = Math.log(p50Ms);
  const sigma = (Math.log(p95Ms) - mu) / Z_95;
  const sample = Math.exp(mu + sigma * sampleStandardNormal(random));
  return Math.round(Math.min(sample, maxMs ?? p95Ms * 4));
};

// Share of the delay spent before the first streamed chunk; the rest is spread over the gaps after it.
const TIME_TO_FIRST_CHUNK_SHARE = 0.3;

/** Splits a response delay into the wait before the first chunk and the wait between chunks. */
export const splitStreamDelay = (
  delayMs: number,
  chunkCount: number
): { firstChunkDelayMs: number; chunkDelayMs: number } => {
  const gaps = chunkCount - 1;
  if (gaps <= 0) {
    return { firstChunkDelayMs: delayMs, chunkDelayMs: 0 };
  }
  const firstChunkDelayMs = Math.round(delayMs * TIME_TO_FIRST_CHUNK_SHARE);
  return { firstChunkDelayMs, chunkDelayMs: Math.round((delayMs - firstChunkDelayMs) / gaps) };
};
