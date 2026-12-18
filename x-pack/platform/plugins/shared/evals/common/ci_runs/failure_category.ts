/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type FailureCategory =
  | 'timeout'
  | 'rate_limited'
  | 'auth'
  | 'infrastructure'
  | 'assertion'
  | 'error';

export interface FailureClassification {
  category: FailureCategory;
  /** The most telling line of the log, e.g. the assertion or error message. */
  headline?: string;
}

const MAX_HEADLINE_LENGTH = 200;

/**
 * Ordered most specific first: a log full of "fetch failed … ran out of retries" is an
 * infrastructure problem even though it also mentions retries, and a timeout wins over the
 * connection errors it usually causes.
 */
const RULES: Array<{ category: FailureCategory; pattern: RegExp }> = [
  {
    category: 'timeout',
    pattern: /timed out|TimeoutError|Timeout of \d+ms exceeded|exceeded the (step )?timeout/i,
  },
  { category: 'rate_limited', pattern: /\b429\b|Too Many Requests|rate.?limit/i },
  {
    category: 'auth',
    pattern:
      /\b401\b|\b403\b|Unauthorized|Forbidden|missing authentication credentials|invalid api key/i,
  },
  {
    category: 'infrastructure',
    pattern:
      /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|agent (was )?lost|ran out of retries|Kibana (server )?(is )?not (ready|available)/i,
  },
  {
    category: 'assertion',
    pattern: /expect\(received\)|AssertionError|toEqual\(expected\)|toBe\(expected\)|Expected:/,
  },
];

const HEADLINE_PATTERNS = [/^\s*(?:\w*Error|Error): .+$/m, /^\s*.*\b(?:failed|FAILED)\b.*$/m];

const toHeadline = (log: string): string | undefined => {
  for (const pattern of HEADLINE_PATTERNS) {
    const match = pattern.exec(log);
    if (match) {
      const line = match[0].trim();
      return line.length > MAX_HEADLINE_LENGTH ? `${line.slice(0, MAX_HEADLINE_LENGTH)}…` : line;
    }
  }
  return undefined;
};

/**
 * Labels a failed step from its Buildkite state and log excerpt with simple rules, so the cause
 * is visible at a glance without an AI call. Returns undefined when there is nothing to go on.
 */
export const classifyFailure = ({
  state,
  log,
}: {
  state: string;
  log?: string;
}): FailureClassification | undefined => {
  if (state === 'timed_out') {
    return { category: 'timeout', ...(log ? { headline: toHeadline(log) } : {}) };
  }
  if (!log) {
    return undefined;
  }
  const headline = toHeadline(log);
  const rule = RULES.find(({ pattern }) => pattern.test(log));
  return { category: rule?.category ?? 'error', ...(headline ? { headline } : {}) };
};
