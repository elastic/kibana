/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CheckSourceResponse, ScanSource } from '../../common/source_scan';

/** One request, so a wrong key shows in a moment instead of after a failed scan. */
export const CHECK_TIMEOUT_MS = 8_000;

export interface CheckExecuteResult {
  status: 'ok' | 'error';
  data?: unknown;
  message?: string;
}

/** Sends the one request and returns what the connector answered. */
export type CheckExecute = () => Promise<CheckExecuteResult>;

const AUTH_MESSAGE =
  /\b40[13]\b|unauthori[sz]ed|forbidden|bad credentials|invalid (api )?(key|token)|authentication failed|access denied/i;

const PAGERDUTY_NATIVE_HINT =
  'PagerDuty rejected this key. Paste the API token only; the Token token= prefix is added for you.';
const PAGERDUTY_HTTP_HINT = 'PagerDuty rejected this key. Check the API key.';
const ROOTLY_HINT =
  'Rootly rejected this token. Paste the API token only, Bearer is added for you.';
const ELASTICSEARCH_HINT =
  'Elasticsearch rejected this key. Check the API key can read traces-*, logs-* and metrics-*.';
const GITHUB_HINT = 'GitHub rejected this token. Check it has read access to the organisation.';

/** The hint for a rejected key. `native` is the service's own connector type, not an HTTP one. */
export const authHint = (source: ScanSource, native: boolean): string => {
  if (source === 'github') return GITHUB_HINT;
  if (source === 'elasticsearch') return ELASTICSEARCH_HINT;
  if (source === 'rootly') return ROOTLY_HINT;
  return native ? PAGERDUTY_NATIVE_HINT : PAGERDUTY_HTTP_HINT;
};

/** The lightest read each source offers: it needs a valid key and nothing else. */
export const CHECK_REQUESTS = {
  pagerduty: {
    method: 'GET' as const,
    path: '/abilities',
    headers: { Accept: 'application/vnd.pagerduty+json;version=2' },
  },
  rootly: {
    method: 'GET' as const,
    path: '/teams',
    query: { 'page[size]': 1 },
    headers: { Accept: 'application/vnd.api+json' },
  },
  /** GitHub is read through the connector's `callTool`. */
  github: { tool: 'search_repositories', arguments: { query: 'is:public', perPage: 1 } },
};

const timedOut = Symbol('timed out');

/**
 * Runs the check. Only a clear 401 or 403 is `auth_failed`; a slow, failing or odd answer is
 * `unreachable`, which never blocks the scan. Messages from the executor are never returned.
 */
export const checkCredentials = async ({
  source,
  native,
  execute,
  timeoutMs = CHECK_TIMEOUT_MS,
}: {
  source: ScanSource;
  native: boolean;
  execute: CheckExecute;
  timeoutMs?: number;
}): Promise<CheckSourceResponse> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let outcome: CheckExecuteResult | typeof timedOut;
  try {
    outcome = await Promise.race([
      execute(),
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), timeoutMs);
      }),
    ]);
  } catch {
    return { result: 'unreachable' };
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (outcome === timedOut) return { result: 'unreachable' };

  const authFailed = (status?: number): CheckSourceResponse => ({
    result: 'auth_failed',
    ...(status ? { status } : {}),
    hint: authHint(source, native),
  });
  const data = outcome.data as { status?: unknown } | undefined;
  const httpStatus = typeof data?.status === 'number' ? data.status : undefined;
  if (outcome.status === 'ok' && httpStatus !== undefined) {
    if (httpStatus === 401 || httpStatus === 403) return authFailed(httpStatus);
    return httpStatus >= 500 ? { result: 'unreachable', status: httpStatus } : { result: 'ok' };
  }
  if (outcome.status === 'error') {
    return AUTH_MESSAGE.test(outcome.message ?? '')
      ? authFailed(/\b403\b|forbidden/i.test(outcome.message ?? '') ? 403 : 401)
      : { result: 'unreachable' };
  }
  return { result: 'ok' };
};
