/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { Signal, SourceType } from './sources';
import { SOURCE_TYPES, SOURCE_TYPE_TRAITS } from './sources';

/** Where a source receives data on the ingest collector. */
export interface SourceEndpoint {
  sourceId: string;
  type: SourceType;
  /** `<managed input URL>/sources/<type segment>/<source id>`, without a signal suffix. */
  baseUrl: string;
}

/** What the collector appends to a source's base URL for each signal, by source type. */
const SIGNAL_PATHS: Readonly<Record<SourceType, Partial<Record<Signal, string>>>> = {
  otlp: { logs: '/v1/logs', metrics: '/v1/metrics', traces: '/v1/traces' },
  async_bulk: { docs: '/_bulk' },
  prometheus_remote_write: { metrics: '/api/v1/write' },
};

/** The endpoint of a source on the managed input URL Kibana advertises. */
export const getSourceEndpoint = (
  managedInputUrl: string,
  { id, type }: { id: string; type: SourceType }
): SourceEndpoint => ({
  sourceId: id,
  type,
  baseUrl: `${managedInputUrl}/sources/${SOURCE_TYPE_TRAITS[type].pathSegment}/${encodeURIComponent(
    id
  )}`,
});

/** The URL one signal of a source is posted to. */
export const getSignalUrl = ({ baseUrl, type }: SourceEndpoint, signal: Signal): string => {
  const path = SIGNAL_PATHS[type][signal];
  if (!path) {
    throw new Error(`A ${type} source does not receive ${signal}`);
  }
  return `${baseUrl}${path}`;
};

/** The URLs of a source's signals, as its flyout in the map lists them. */
export const listSignalUrls = (endpoint: SourceEndpoint, signals: readonly Signal[]): string[] =>
  signals.map((signal) => getSignalUrl(endpoint, signal));

export interface ParsedEndpoint {
  endpoint: SourceEndpoint;
  /** The signal the URL names, when it is a signal's full URL rather than the base. */
  signal?: Signal;
}

/**
 * Accepts an endpoint copied from a source's flyout in the UI, in any form it shows: the
 * base an OpenTelemetry exporter is configured with (`…/sources/otlp/<source>`), one
 * signal's URL (`…/v1/traces`), a bulk URL (`…/sources/elasticsearch/<source>/_bulk`) or a
 * remote write URL (`…/sources/prometheus-remote-write/<source>/api/v1/write`).
 */
export const parseSourceEndpoint = (value: string): ParsedEndpoint => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw createFlagError(`--endpoint "${value}" is not a URL`);
  }

  for (const type of SOURCE_TYPES) {
    const { pathSegment } = SOURCE_TYPE_TRAITS[type];
    const match = new RegExp(`^(.*/sources/${pathSegment}/([^/]+))(/.*)?$`).exec(
      parsed.pathname.replace(/\/+$/, '')
    );
    if (match) {
      const [, basePath, sourceId, suffix] = match;
      const signal = Object.entries(SIGNAL_PATHS[type]).find(([, path]) => path === suffix)?.[0];
      return {
        endpoint: {
          sourceId: decodeURIComponent(sourceId),
          type,
          baseUrl: `${parsed.origin}${basePath}`,
        },
        ...(signal ? { signal: signal as Signal } : {}),
      };
    }
  }

  throw createFlagError(
    `--endpoint must be a source's endpoint, such as http://localhost:14318/sources/otlp/<source id>`
  );
};
