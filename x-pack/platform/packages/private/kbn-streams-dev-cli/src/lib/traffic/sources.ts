/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

/** What a source can carry. `docs` are documents written with the Elasticsearch bulk API. */
export const SIGNALS = ['logs', 'metrics', 'traces', 'docs'] as const;
export type Signal = (typeof SIGNALS)[number];

/**
 * The source types the distributor compiles: the three "managed" ones, whose data passes
 * through the ingest collector. Kibana's schema names more ("direct" types that write
 * straight to Elasticsearch), but no backend service implements those.
 */
export const SOURCE_TYPES = ['otlp', 'async_bulk', 'prometheus_remote_write'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

interface SourceTypeTraits {
  /** The type's name in Kibana's source API key route. */
  slug: string;
  /** The type's segment in ingest collector paths: `/sources/<segment>/<source id>`. */
  pathSegment: string;
  /** Signals the transpiler lets this type declare that this CLI can generate. */
  signals: readonly Signal[];
}

export const SOURCE_TYPE_TRAITS: Readonly<Record<SourceType, SourceTypeTraits>> = {
  otlp: { slug: 'otlp', pathSegment: 'otlp', signals: ['logs', 'metrics', 'traces'] },
  async_bulk: { slug: 'async-bulk', pathSegment: 'elasticsearch', signals: ['docs'] },
  prometheus_remote_write: {
    slug: 'prometheus-remote-write',
    pathSegment: 'prometheus-remote-write',
    signals: ['metrics'],
  },
};

export const isSourceType = (type: string): type is SourceType =>
  SOURCE_TYPES.some((known) => known === type);

export const isSignal = (signal: string): signal is Signal =>
  SIGNALS.some((known) => known === signal);

/** A source of the published unit that traffic can be sent to. */
export interface TrafficSource {
  id: string;
  type: SourceType;
  /** The signals to send: what the source declares, of what its type can carry. */
  signals: Signal[];
}

/** The sources of a unit this CLI can feed, each with the signals it declares. */
export const listTrafficSources = (unit: StreamsUnit.Configuration): TrafficSource[] =>
  unit.sources.flatMap(({ id, type, supported_telemetry: declared }) => {
    if (!isSourceType(type)) {
      return [];
    }
    const signals = SOURCE_TYPE_TRAITS[type].signals.filter((signal) => declared.includes(signal));
    return signals.length > 0 ? [{ id, type, signals }] : [];
  });
