/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A technology the report names, reduced to what Hunt matches against datasets. */
export interface ReportTechnologyEntry {
  vendor?: string;
  product?: string;
}

/**
 * What a stored report says about the technology it is about, as `extracted.technologies[]`
 * records it. Enrich writes the field; this reader is deliberately tolerant and shares no type
 * with the writer, so a missing, older or malformed value can only ever mean "hunt as today".
 *
 * - `not_assessed`: the field is absent or is not an array, or its `technologies_version` is not
 *   one this reader knows.
 * - `none_named`: an empty array, the report was assessed and names no specific technology.
 * - `named`: a populated array. `deviceOnly` is true only when every entry is a network
 *   appliance or an OT/ICS device; any other kind, an unknown kind or a malformed entry makes it
 *   false, so a list that is not clearly all devices never skips a hunt.
 */
export type ReportTechnologies =
  | { status: 'not_assessed' }
  | { status: 'none_named' }
  | {
      status: 'named';
      label: string;
      deviceOnly: boolean;
      /** At least one entry is a network appliance, which network telemetry can speak for. */
      hasNetworkAppliance: boolean;
      /** The vendor and product of the first entries, bounded. */
      entries: ReportTechnologyEntry[];
    };

/** The only kinds that can skip a hunt: a device or appliance does not run on a monitored host. */
const DEVICE_KINDS: ReadonlySet<string> = new Set(['network_appliance', 'ot_ics_device']);

/** The `extracted.technologies_version` this reader understands. */
const KNOWN_VERSION = 1;

const MAX_LABEL_CHARS = 120;
const MAX_ENTRIES = 10;
const GENERIC_LABEL = 'the technology the report names';

const asText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, MAX_LABEL_CHARS) : undefined;
};

const entryOf = (entry: unknown): ReportTechnologyEntry | undefined => {
  if (typeof entry !== 'object' || entry === null) return undefined;
  const { vendor, product } = entry as { vendor?: unknown; product?: unknown };
  const parsed = { vendor: asText(vendor), product: asText(product) };
  return parsed.vendor === undefined && parsed.product === undefined ? undefined : parsed;
};

const labelOf = ({ vendor, product }: ReportTechnologyEntry): string =>
  [vendor, product].filter(Boolean).join(' ');

const kindOf = (entry: unknown): string | undefined => {
  if (typeof entry !== 'object' || entry === null) return undefined;
  const { kind } = entry as { kind?: unknown };
  return typeof kind === 'string' ? kind : undefined;
};

const isKnownVersion = (version: unknown): boolean =>
  version === undefined || version === null || Number(version) === KNOWN_VERSION;

const clampLabel = (label: string): string =>
  label.length > MAX_LABEL_CHARS ? `${label.slice(0, MAX_LABEL_CHARS - 1)}…` : label;

export const readReportTechnologies = (raw: unknown, version?: unknown): ReportTechnologies => {
  if (!Array.isArray(raw) || !isKnownVersion(version)) return { status: 'not_assessed' };
  if (raw.length === 0) return { status: 'none_named' };
  const named = raw.flatMap((item) => {
    const entry = entryOf(item);
    return entry === undefined ? [] : [entry];
  });
  const [first, ...others] = named;
  const label =
    first === undefined
      ? GENERIC_LABEL
      : `${labelOf(first)}${others.length > 0 ? ` and ${others.length} more` : ''}`;
  const kinds = raw.map(kindOf);
  return {
    status: 'named',
    label: clampLabel(label),
    // Entries past the limit are never matched against datasets, so a list that long cannot
    // support a skip: the vendor that matches could be one of the entries cut.
    // An entry with no vendor or product is never matched either, so it cannot support a skip.
    deviceOnly:
      raw.length <= MAX_ENTRIES &&
      named.length === raw.length &&
      kinds.every((kind) => kind !== undefined && DEVICE_KINDS.has(kind)),
    hasNetworkAppliance: kinds.includes('network_appliance'),
    entries: named.slice(0, MAX_ENTRIES),
  };
};
