/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import { createFailError } from '@kbn/dev-cli-errors';
import { buildBulkRequest } from './bulk/bulk_request';
import type { SourceEndpoint } from './endpoint';
import { getSignalUrl } from './endpoint';
import type { IngestRequest } from './http_sender';
import { NO_RESPONSE_STATUS, isAccepted, postToIngest } from './http_sender';
import { OTLP_JSON_HEADERS } from './otlp/values';
import { buildRemoteWriteRequest } from './prometheus/remote_write';
import type { Signal } from './sources';

const POLL_MS = 2000;
const ATTEMPTS = 30;

export interface SourceReadinessOptions {
  endpoint: SourceEndpoint;
  /** Any signal the source receives; the probe is posted to its URL. */
  signal: Signal;
  apiKey: string;
  projectId: string;
}

const EXPLANATIONS: Readonly<Record<number, string>> = {
  0: 'Nothing answers. Is the port-forward to the ingest collector running? Run `setup`.',
  401: 'The API key was refused.',
  403: 'The ingest collector does not know the source, or the key is for another one. Is the unit published?',
  503: 'The ingest collector cannot validate sources. Run `status`.',
};

const OTLP_EMPTY_BODIES: Readonly<Partial<Record<Signal, string>>> = {
  logs: JSON.stringify({ resourceLogs: [] }),
  metrics: JSON.stringify({ resourceMetrics: [] }),
  traces: JSON.stringify({ resourceSpans: [] }),
};

/** A request that carries nothing: it is authenticated and validated, and writes no data. */
const buildProbe = (endpoint: SourceEndpoint, signal: Signal): IngestRequest => {
  const url = getSignalUrl(endpoint, signal);
  switch (endpoint.type) {
    case 'otlp':
      return { url, body: OTLP_EMPTY_BODIES[signal] ?? '{}', headers: OTLP_JSON_HEADERS };
    case 'prometheus_remote_write':
      return buildRemoteWriteRequest(url, []);
    case 'async_bulk':
      return buildBulkRequest(url, '', []);
  }
};

/**
 * Waits until the ingest collector admits requests for a source. It learns of a newly
 * published source when it next refreshes its registry from the distributor, about ten
 * seconds later; until then it answers 403. Authentication and source validation come
 * before the body is read, so an empty request is enough to tell.
 */
export const waitForSource = async ({
  endpoint,
  signal,
  apiKey,
  projectId,
}: SourceReadinessOptions): Promise<void> => {
  const probe = buildProbe(endpoint, signal);
  let status = NO_RESPONSE_STATUS;
  let error: string | undefined;

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    ({ status, error } = await postToIngest(probe, { apiKey, projectId }));
    // 401 will not fix itself by waiting; the caller decides whether to renew the key.
    if (isAccepted(status) || status === 401) {
      return;
    }
    // The sender has already retried a silent endpoint with backoff: nothing is listening.
    if (status === NO_RESPONSE_STATUS) {
      break;
    }
    // Past authentication and source validation; only the empty body was objected to.
    if (status === 400) {
      return;
    }
    await sleep(POLL_MS);
  }

  throw createFailError(
    `Source ${endpoint.sourceId} is not accepting data (${status || 'no response'}${
      error ? `: ${error}` : ''
    }).\n${EXPLANATIONS[status] ?? ''}`
  );
};
