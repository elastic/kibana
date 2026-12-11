/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Deterministic pruning of a metrics source's fields before the agent sees them.

import { topFamilies } from './metric_families';

const RATE_SUFFIXES = ['.rate', '_rate', '.per_sec', '_per_sec', '.persec', '_persec'];

/** Pairs a field with its rate twin (same name plus a rate suffix) and keeps only the base. */
export const collapseRatePairs = (
  names: readonly string[]
): { kept: string[]; collapsed: Array<{ field: string; rate_field: string }> } => {
  const present = new Set(names);
  const collapsed: Array<{ field: string; rate_field: string }> = [];
  const dropped = new Set<string>();
  for (const name of names) {
    for (const suffix of RATE_SUFFIXES) {
      const rate = `${name}${suffix}`;
      if (present.has(rate) && !dropped.has(name)) {
        collapsed.push({ field: name, rate_field: rate });
        dropped.add(rate);
      }
    }
  }
  return { kept: names.filter((name) => !dropped.has(name)), collapsed };
};

export interface FieldActivity {
  count: number;
  min: number | null;
  max: number | null;
}

export type InactiveReason = 'no_data' | 'always_zero' | 'constant';

/** Says why a field carries no signal in the window, or undefined when it does. */
export const inactiveReason = ({ count, min, max }: FieldActivity): InactiveReason | undefined => {
  if (count === 0) {
    return 'no_data';
  }
  if (min === null || max === null || min !== max) {
    return undefined;
  }
  return min === 0 ? 'always_zero' : 'constant';
};

const SEPARATORS = ['.', '-', '_', ':'];
const MAX_STREAM_METRIC_FAMILIES = 8;

const commonPrefix = (values: readonly string[]): string => {
  let prefix = values[0] ?? '';
  for (const value of values) {
    while (!value.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
    }
  }
  return prefix;
};

const commonSuffix = (values: readonly string[]): string => {
  const reversed = commonPrefix(values.map((value) => [...value].reverse().join('')));
  return [...reversed].reverse().join('');
};

export interface StreamFamily {
  /** The shared name with `*` where the streams differ. */
  pattern: string;
  streams: number;
  metric_fields: number;
  /** The family's own metric families, largest first. */
  metric_families: Array<{ family: string; metrics: number }>;
  /** What differs between the streams' names, usually an entity such as a service. */
  entity_values: string[];
}

/** Merges data streams that carry exactly the same metric fields into one family each. */
export const mergeStreamsBySchema = (
  streamFields: ReadonlyMap<string, ReadonlySet<string>>,
  maxValues = 30
): { families: StreamFamily[]; single: string[] } => {
  const bySignature = new Map<string, string[]>();
  for (const [stream, fields] of streamFields) {
    if (fields.size === 0) {
      continue;
    }
    const signature = [...fields].sort().join('|');
    bySignature.set(signature, [...(bySignature.get(signature) ?? []), stream]);
  }
  const families: StreamFamily[] = [];
  const single: string[] = [];
  for (const [signature, streams] of bySignature) {
    if (streams.length < 2) {
      single.push(...streams);
      continue;
    }
    const sorted = [...streams].sort();
    // Cut at name separators so `app.allocator` and `app.agent` don't share a stray `a`.
    const rawPrefix = commonPrefix(sorted);
    const prefix = rawPrefix.slice(
      0,
      Math.max(...SEPARATORS.map((sep) => rawPrefix.lastIndexOf(sep))) + 1
    );
    const rawSuffix = commonSuffix(sorted.map((stream) => stream.slice(prefix.length)));
    const cuts = SEPARATORS.map((sep) => rawSuffix.indexOf(sep)).filter((index) => index >= 0);
    const suffix = cuts.length > 0 ? rawSuffix.slice(Math.min(...cuts)) : '';
    families.push({
      pattern: `${prefix}*${suffix}`,
      streams: sorted.length,
      metric_fields: signature.split('|').length,
      metric_families: topFamilies(signature.split('|'), MAX_STREAM_METRIC_FAMILIES),
      entity_values: sorted
        .map((stream) => stream.slice(prefix.length, stream.length - suffix.length))
        .slice(0, maxValues),
    });
  }
  return { families: families.sort((left, right) => right.streams - left.streams), single };
};

/** Data stream name of a backing index such as `remote:.ds-metrics-a-default-2026.11.30-000001`. */
export const toDataStreamName = (index: string): string => {
  const separator = index.lastIndexOf(':');
  const cluster = separator >= 0 ? index.slice(0, separator + 1) : '';
  const name = separator >= 0 ? index.slice(separator + 1) : index;
  const match = /^\.ds-(.+)-\d{4}\.\d{2}\.\d{2}-\d+$/.exec(name);
  return `${cluster}${match ? match[1] : name}`;
};
