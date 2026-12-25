/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorConfigProperties, ConnectorConfiguration } from '../types';

export const DISCOVERED_STREAMS_FIELD = 'discovered_streams';
export const STREAM_SELECTION_FIELD = 'stream_selection';
export const DISCOVERY_REQUESTED_AT_FIELD = 'discovery_requested_at';

/** Fields the connectors service and the Streams tab exchange data through, they are no settings. */
export const STREAM_DISCOVERY_FIELDS: string[] = [
  DISCOVERED_STREAMS_FIELD,
  STREAM_SELECTION_FIELD,
  DISCOVERY_REQUESTED_AT_FIELD,
];

export const DISCOVERY_REFRESH_TIMEOUT_MS = 60_000;

export type StreamSyncMode = 'full' | 'incremental' | 'streaming';
export const STREAM_SYNC_MODES: StreamSyncMode[] = ['full', 'incremental', 'streaming'];

export interface DiscoveredStreamField {
  name: string;
  type?: string;
}

export interface DiscoveredStream {
  defaultCursorField?: string;
  fields: DiscoveredStreamField[];
  name: string;
  primaryKey: string[];
  streamingUnavailableReason?: string;
  supportedSyncModes: StreamSyncMode[];
  unreadableReason?: string;
}

export interface DiscoveredStreams {
  discoveredAt?: string;
  error?: string;
  streams: DiscoveredStream[];
  truncated: boolean;
}

export type DiscoveredStreamsResult =
  | { catalog: DiscoveredStreams; state: 'ready' }
  | { state: 'pending' }
  | { state: 'invalid' };

export interface SelectedStream {
  cursor_field: string | null;
  name: string;
  sync_mode: StreamSyncMode;
}

export interface StreamSelectionRow {
  cursorField?: string;
  selected: boolean;
  syncMode: StreamSyncMode;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

const isSyncMode = (value: unknown): value is StreamSyncMode =>
  STREAM_SYNC_MODES.includes(value as StreamSyncMode);

const fieldValue = (configuration: ConnectorConfiguration | null | undefined, field: string) =>
  (configuration?.[field] as ConnectorConfigProperties | null | undefined)?.value;

const parseJson = (value: unknown): { parsed?: unknown; valid: boolean } => {
  if (isRecord(value) || Array.isArray(value)) {
    return { parsed: value, valid: true };
  }
  if (typeof value !== 'string') {
    return { valid: false };
  }
  try {
    return { parsed: JSON.parse(value), valid: true };
  } catch (error) {
    return { valid: false };
  }
};

const reasonOf = (value: unknown): string | undefined =>
  nonEmptyString(value) ?? (isRecord(value) ? nonEmptyString(value.reason) : undefined);

const STREAMING_REASON_KEYS = [
  'streaming_unavailable_reason',
  'streaming_unsupported_reason',
  'cannot_stream_reason',
  'streaming_reason',
  'streaming',
];

const parseStream = (stream: unknown): DiscoveredStream | undefined => {
  if (!isRecord(stream)) {
    return undefined;
  }
  const name = nonEmptyString(stream.name) ?? nonEmptyString(stream.id);
  if (!name) {
    return undefined;
  }
  const supported = Array.isArray(stream.supported_sync_modes) ? stream.supported_sync_modes : [];
  const supportedSyncModes = STREAM_SYNC_MODES.filter(
    (mode) => supported.includes(mode) && (mode !== 'streaming' || stream.can_stream !== false)
  );
  return {
    defaultCursorField: nonEmptyString(stream.default_cursor_field),
    fields: (Array.isArray(stream.fields) ? stream.fields : []).flatMap((field) =>
      isRecord(field) && typeof field.name === 'string'
        ? [{ name: field.name, type: nonEmptyString(field.type) }]
        : typeof field === 'string'
          ? [{ name: field }]
          : []
    ),
    name,
    primaryKey: stringList(stream.primary_key),
    streamingUnavailableReason: supportedSyncModes.includes('streaming')
      ? undefined
      : STREAMING_REASON_KEYS.map((key) => reasonOf(stream[key])).find(Boolean),
    supportedSyncModes: supportedSyncModes.length > 0 ? supportedSyncModes : ['full'],
    unreadableReason: reasonOf(stream.unreadable),
  };
};

export const hasStreamDiscovery = (
  configuration: ConnectorConfiguration | null | undefined
): boolean => Boolean(configuration?.[DISCOVERED_STREAMS_FIELD]);

export const parseDiscoveredStreams = (
  configuration: ConnectorConfiguration | null | undefined
): DiscoveredStreamsResult => {
  const value = fieldValue(configuration, DISCOVERED_STREAMS_FIELD);
  if (value === undefined || value === null || value === '') {
    return { state: 'pending' };
  }
  const { parsed } = parseJson(value);
  if (!isRecord(parsed)) {
    return { state: 'invalid' };
  }
  return {
    catalog: {
      discoveredAt: nonEmptyString(parsed.discovered_at),
      error: reasonOf(parsed.error),
      streams: (Array.isArray(parsed.streams) ? parsed.streams : []).flatMap((stream) => {
        const discovered = parseStream(stream);
        return discovered ? [discovered] : [];
      }),
      truncated: parsed.truncated === true,
    },
    state: 'ready',
  };
};

export type StreamSelectionResult =
  | { selection: SelectedStream[]; state: 'selected' }
  | { state: 'none' }
  | { state: 'invalid' };

export const parseStreamSelection = (
  configuration: ConnectorConfiguration | null | undefined
): StreamSelectionResult => {
  const value = fieldValue(configuration, STREAM_SELECTION_FIELD);
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return { state: 'none' };
  }
  const { parsed, valid } = parseJson(value);
  if (valid && parsed === null) {
    return { state: 'none' };
  }
  const entries = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.selected_streams)
      ? parsed.selected_streams
      : isRecord(parsed) && Array.isArray(parsed.streams)
        ? parsed.streams
        : undefined;
  if (!entries) {
    return { state: 'invalid' };
  }
  return {
    selection: entries.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.name !== 'string' || entry.selected === false) {
        return [];
      }
      return [
        {
          name: entry.name,
          sync_mode: isSyncMode(entry.sync_mode) ? entry.sync_mode : 'full',
          cursor_field: nonEmptyString(entry.cursor_field) ?? null,
        },
      ];
    }),
    state: 'selected',
  };
};

export const getStreamSelectionRow = (
  stream: DiscoveredStream,
  selection: SelectedStream[]
): StreamSelectionRow => {
  const saved = selection.find(({ name }) => name === stream.name);
  return {
    cursorField: saved?.cursor_field ?? stream.defaultCursorField,
    selected: Boolean(saved),
    syncMode:
      saved && stream.supportedSyncModes.includes(saved.sync_mode)
        ? saved.sync_mode
        : stream.supportedSyncModes[0],
  };
};

export const buildStreamSelection = (
  rows: Array<{ name: string; selection: StreamSelectionRow }>
): SelectedStream[] =>
  rows
    .filter(({ selection }) => selection.selected)
    .map(({ name, selection }) => ({
      name,
      sync_mode: selection.syncMode,
      cursor_field:
        selection.syncMode === 'incremental' && selection.cursorField
          ? selection.cursorField
          : null,
    }));

/** An empty value tells the connectors service to sync what the other settings say. */
export const NO_STREAM_SELECTION = '';

export const serializeStreamSelection = (selection: SelectedStream[]): string =>
  JSON.stringify(selection);

const STREAM_NAME_PREFIX = 'table:';

export const getStreamDisplayName = (name: string): string =>
  name.startsWith(STREAM_NAME_PREFIX) ? name.slice(STREAM_NAME_PREFIX.length) : name;

/** Streams whose documents the next full sync removes when `next` replaces `previous`. */
export const getRemovedStreams = (
  previous: SelectedStream[] | undefined,
  next: SelectedStream[],
  discovered: DiscoveredStream[]
): string[] => {
  const kept = new Set(next.map(({ name }) => name));
  const synced = previous ? previous.map(({ name }) => name) : discovered.map(({ name }) => name);
  return synced.filter((name) => !kept.has(name));
};

export type DiscoveryRefreshState = 'idle' | 'refreshing' | 'timed_out';

export const getDiscoveryRefreshState = ({
  discoveredAt,
  now,
  requestedAt,
  timeoutMs = DISCOVERY_REFRESH_TIMEOUT_MS,
}: {
  discoveredAt?: string;
  now: number;
  requestedAt?: string;
  timeoutMs?: number;
}): DiscoveryRefreshState => {
  const requested = requestedAt ? Date.parse(requestedAt) : NaN;
  if (Number.isNaN(requested)) {
    return 'idle';
  }
  const discovered = discoveredAt ? Date.parse(discoveredAt) : NaN;
  if (!Number.isNaN(discovered) && discovered >= requested) {
    return 'idle';
  }
  return now - requested > timeoutMs ? 'timed_out' : 'refreshing';
};

export const getDiscoveryRequestedAt = (
  configuration: ConnectorConfiguration | null | undefined
): string | undefined => nonEmptyString(fieldValue(configuration, DISCOVERY_REQUESTED_AT_FIELD));
