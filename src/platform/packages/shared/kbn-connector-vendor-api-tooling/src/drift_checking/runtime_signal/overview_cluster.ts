/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { timeoutSignal } from '@kbn/std';
import { JSON_HEADERS } from '../../emulator/contract/json_headers';
import type { EsqlResult } from './runtime_query';

/** Runs an ES|QL query with named parameters and returns its columns and rows. */
export type RunEsql = (query: string, params: Array<Record<string, string>>) => Promise<EsqlResult>;

const REQUEST_TIMEOUT_MS = 120_000;

/** The Elasticsearch endpoint of a Cloud ID: `name:base64(host$elasticsearch-id$kibana-id)`. */
const elasticsearchUrlOf = (cloudId: string): string => {
  const [host, elasticsearchId] = Buffer.from(cloudId.split(':').pop() ?? '', 'base64')
    .toString('utf8')
    .split('$');
  if (!host || !elasticsearchId) {
    throw new Error('The Cloud ID is not a valid Elastic Cloud ID');
  }
  return `https://${elasticsearchId}.${host}`;
};

export interface OverviewClusterOptions {
  readonly cloudId: string;
  /** A read-only API key for the cluster the OTel metrics are queried on. */
  readonly apiKey: string;
  readonly fetchImplementation?: typeof fetch;
}

/** Queries the cluster the Kibana OTel metrics of the deployments Elastic runs land on. */
export const createOverviewClusterClient = ({
  cloudId,
  apiKey,
  fetchImplementation = fetch,
}: OverviewClusterOptions): RunEsql => {
  const url = `${elasticsearchUrlOf(cloudId)}/_query`;
  return async (query, params) => {
    const deadline = timeoutSignal(REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImplementation(url, {
        method: 'POST',
        headers: { authorization: `ApiKey ${apiKey}`, ...JSON_HEADERS },
        body: JSON.stringify({ query, params }),
        signal: deadline,
      });
      if (!response.ok) {
        // The body can name the query's fields but never the key, which only the header holds.
        throw new Error(
          `The metrics query failed with ${response.status}: ${(await response.text()).slice(0, 300)}`
        );
      }
      return await response.json();
    } finally {
      deadline.dispose();
    }
  };
};
