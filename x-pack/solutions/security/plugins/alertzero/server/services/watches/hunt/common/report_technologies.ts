/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What a stored report says about the technology it is about, as `extracted.technologies[]`
 * records it. Enrich writes the field; this reader is deliberately tolerant and shares no type
 * with the writer, so a missing, older or malformed value can only ever mean "hunt as today".
 *
 * - `not_assessed`: the field is absent or is not an array.
 * - `none_named`: an empty array, the report was assessed and names no specific technology.
 * - `named`: a populated array. `deviceOnly` is true only when every entry is a network
 *   appliance or an OT/ICS device; any other kind, an unknown kind or a malformed entry makes it
 *   false, so a list that is not clearly all devices never skips a hunt.
 */
export type ReportTechnologies =
  | { status: 'not_assessed' }
  | { status: 'none_named' }
  | { status: 'named'; label: string; deviceOnly: boolean };

/** The only kinds that can skip a hunt: a device or appliance does not run on a monitored host. */
const DEVICE_KINDS: ReadonlySet<string> = new Set(['network_appliance', 'ot_ics_device']);

const MAX_LABEL_CHARS = 120;
const GENERIC_LABEL = 'the technology the report names';

const asText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const labelOf = (entry: unknown): string | undefined => {
  if (typeof entry !== 'object' || entry === null) return undefined;
  const { vendor, product } = entry as { vendor?: unknown; product?: unknown };
  const text = [asText(vendor), asText(product)].filter(Boolean).join(' ');
  return text.length > 0 ? text : undefined;
};

const isDeviceEntry = (entry: unknown): boolean => {
  if (typeof entry !== 'object' || entry === null) return false;
  const { kind } = entry as { kind?: unknown };
  return typeof kind === 'string' && DEVICE_KINDS.has(kind);
};

export const readReportTechnologies = (raw: unknown): ReportTechnologies => {
  if (!Array.isArray(raw)) return { status: 'not_assessed' };
  if (raw.length === 0) return { status: 'none_named' };
  const label = raw.map(labelOf).find((text) => text !== undefined) ?? GENERIC_LABEL;
  return {
    status: 'named',
    label: label.length > MAX_LABEL_CHARS ? `${label.slice(0, MAX_LABEL_CHARS - 1)}…` : label,
    deviceOnly: raw.every(isDeviceEntry),
  };
};
