/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CallGithubTool } from './import_github';

/** GitHub's MCP endpoint answers 429 as "too many requests"; a secondary limit says "rate limit". */
export const isRateLimited = (message?: string): boolean =>
  message !== undefined && /too many requests|rate limit|\b429\b|secondary limit/i.test(message);

const RETRIES = 4;
const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 20_000;
/** Calls start at least this far apart, across every worker that shares the wrapper. */
const MIN_GAP_MS = 120;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** "retry after 12 seconds" / "retry-after: 12" in an error message, in milliseconds. */
const retryAfterMs = (message?: string): number | undefined => {
  const match = /retry[ -]?after\D{0,3}(\d+)/i.exec(message ?? '');
  return match ? Math.min(Number(match[1]) * 1_000, MAX_DELAY_MS) : undefined;
};

/**
 * Wraps a GitHub tool call so a rate-limited answer is tried again, with exponential backoff and
 * jitter, instead of failing the scan. One wrapper is shared by the scan's workers, so it also
 * spaces calls out. After the last retry the rate-limit error is returned as it was.
 */
export const withRateLimitRetry = (
  callTool: CallGithubTool,
  {
    sleep = defaultSleep,
    retries = RETRIES,
    baseDelayMs = BASE_DELAY_MS,
    minGapMs = MIN_GAP_MS,
    random = Math.random,
  }: {
    sleep?: (ms: number) => Promise<void>;
    retries?: number;
    baseDelayMs?: number;
    minGapMs?: number;
    random?: () => number;
  } = {}
): CallGithubTool => {
  let nextSlot = 0;
  const waitForSlot = async () => {
    const now = Date.now();
    const slot = Math.max(now, nextSlot);
    nextSlot = slot + minGapMs;
    if (slot > now) {
      await sleep(slot - now);
    }
  };
  const attempt = async (name: string, args: Record<string, unknown>) => {
    try {
      return await callTool(name, args);
    } catch (error) {
      // A thrown error is the same as an error answer, so it is retried the same way.
      return {
        status: 'error' as const,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  };
  return async (name, args) => {
    await waitForSlot();
    let response = await attempt(name, args);
    for (let tries = 0; tries < retries && isRateLimited(response.message); tries += 1) {
      const backoff = Math.min(baseDelayMs * 2 ** tries, MAX_DELAY_MS);
      await sleep(
        retryAfterMs(response.message) ?? backoff + Math.floor(random() * backoff * 0.25)
      );
      await waitForSlot();
      response = await attempt(name, args);
    }
    return response;
  };
};
