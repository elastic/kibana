/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataScanSearch } from './scan_data';

/** What Actions answers to an executed sub-action. */
export interface ConnectorExecuteResult {
  status: 'ok' | 'error';
  data?: unknown;
  message?: string;
  serviceMessage?: string;
}

export type ExecuteElasticsearchConnector = (params: {
  subAction: string;
  subActionParams: Record<string, unknown>;
}) => Promise<ConnectorExecuteResult>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isSearchResponse = (value: unknown): boolean =>
  isObject(value) && ('aggregations' in value || 'hits' in value || 'took' in value);

/** The Elasticsearch response, whether Actions hands it back bare or wrapped as `{ data }`. */
export const unwrapSearchResponse = (data: unknown): unknown => {
  if (!isSearchResponse(data) && isObject(data) && isSearchResponse(data.data)) {
    return data.data;
  }
  return data;
};

/** `20s` for 20000 ms: the connector's `timeout` input only takes whole s, m, h or d. */
const esTimeout = (ms: number) => `${Math.max(1, Math.ceil(ms / 1000))}s`;

/**
 * The fixed searches (queries.ts), run on a remote cluster through an Elasticsearch connector's
 * `search` sub-action. Actions holds the credentials; they never reach this code or its errors.
 * The connector takes `index`, `query`, `aggs`, `size` and `timeout` (the client-only flags in the
 * local body, like ignore_unavailable, are dropped: wildcards without a match answer empty).
 * Actions cannot be cancelled, so a stop or the time limit stops waiting for the answer.
 */
export const connectorDataScanSearch =
  (execute: ExecuteElasticsearchConnector): DataScanSearch =>
  async (body, { requestTimeout, signal }) => {
    const { index, query, aggs, size } = body as {
      index: string;
      query?: Record<string, unknown>;
      aggs?: Record<string, unknown>;
      size?: number;
    };
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const giveUp = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('The cluster took too long to answer.')),
        requestTimeout
      );
      onAbort = () => reject(new Error('The scan was stopped.'));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const result = await Promise.race([
        execute({
          subAction: 'search',
          subActionParams: {
            index,
            ...(query ? { query } : {}),
            ...(aggs ? { aggs } : {}),
            size: size ?? 0,
            timeout: esTimeout(requestTimeout),
          },
        }),
        giveUp,
      ]);
      if (result.status !== 'ok') {
        // Actions' message is the connector's own (no header values); the scan scrubs it anyway.
        throw new Error(result.message ?? result.serviceMessage ?? 'The connector search failed.');
      }
      return unwrapSearchResponse(result.data);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
      // The race loser may reject later; nobody is waiting for it.
      giveUp.catch(() => {});
    }
  };

/** A one-document-free search: enough to prove the connector signs in and can reach the cluster. */
export const elasticsearchCheckParams = {
  subAction: 'search',
  subActionParams: {
    index: 'traces-*,logs-*,metrics-*',
    query: { match_all: {} },
    size: 0,
    timeout: '5s',
  },
};
