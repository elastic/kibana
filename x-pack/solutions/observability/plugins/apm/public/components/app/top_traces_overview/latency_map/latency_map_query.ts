/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { EVENT_OUTCOME } from '../../../../../common/es_fields/apm';
import { EventOutcome } from '../../../../../common/event_outcome';
import { mergeKueries } from '../../../../../common/utils/kuery_utils';

/** The query params of the Traces page that are the latency map's. */
export const LATENCY_MAP_QUERY_KEYS = [
  'latencyMapFrom',
  'latencyMapTo',
  'latencyMapMinDuration',
  'latencyMapMaxDuration',
  'latencyMapSelectionFailedOnly',
  'latencyMapFailedOnly',
] as const;

type LatencyMapQueryKey = (typeof LATENCY_MAP_QUERY_KEYS)[number];

export type LatencyMapQuery = Partial<Record<LatencyMapQueryKey, string>>;

/** What the map narrows the trace groups to: a region, the failed traces, or both. */
export interface LatencyMapState {
  /** A region of the map, in the map's units: ISO times and nanoseconds. */
  selection?: LatencyMapSelection;
  /** The map's errors filter, with or without a region. */
  failedOnly: boolean;
}

export const NO_LATENCY_MAP_STATE: LatencyMapState = { failedOnly: false };

/** The map counts durations in nanoseconds, APM in microseconds. */
export const NS_PER_US = 1000;

const toDuration = (value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === '') return undefined;
  const duration = Number(value);
  return Number.isFinite(duration) && duration >= 0 ? duration : undefined;
};

const parseSelection = (query: LatencyMapQuery): LatencyMapSelection | undefined => {
  const { latencyMapFrom: from, latencyMapTo: to } = query;
  const minDuration = toDuration(query.latencyMapMinDuration);
  const maxDuration = toDuration(query.latencyMapMaxDuration);
  if (!from || !to || minDuration === undefined || maxDuration === undefined) return undefined;

  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  // A window or a duration range that is empty or reversed selects nothing a map could show.
  if (!(fromMs < toMs) || !(minDuration < maxDuration)) return undefined;

  return {
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    minDuration,
    maxDuration,
    ...(query.latencyMapSelectionFailedOnly === 'true' ? { failedOnly: true } : {}),
  };
};

/** Reads the map's state from the query of the Traces page. Whatever is not a selection is none. */
export const parseLatencyMapQuery = (query: LatencyMapQuery): LatencyMapState => {
  const selection = parseSelection(query);
  return {
    ...(selection ? { selection } : {}),
    failedOnly: query.latencyMapFailedOnly === 'true',
  };
};

/** The map's state as query params: every key is there, undefined where it is to be removed. */
export const toLatencyMapQuery = ({
  selection,
  failedOnly,
}: LatencyMapState): Record<LatencyMapQueryKey, string | undefined> => ({
  latencyMapFrom: selection?.from,
  latencyMapTo: selection?.to,
  latencyMapMinDuration: selection ? String(selection.minDuration) : undefined,
  latencyMapMaxDuration: selection ? String(selection.maxDuration) : undefined,
  latencyMapSelectionFailedOnly: selection?.failedOnly ? 'true' : undefined,
  latencyMapFailedOnly: failedOnly ? 'true' : undefined,
});

/** A query without the map's params, for links to pages that have no map. */
export const omitLatencyMapQuery = <TQuery extends LatencyMapQuery>(
  query: TQuery
): Omit<TQuery, LatencyMapQueryKey> => {
  const {
    latencyMapFrom,
    latencyMapTo,
    latencyMapMinDuration,
    latencyMapMaxDuration,
    latencyMapSelectionFailedOnly,
    latencyMapFailedOnly,
    ...rest
  } = query;
  return rest;
};

/** Whether a selection still has to do with the time range: any overlap keeps it. */
export const isSelectionInRange = (
  { from, to }: Pick<LatencyMapSelection, 'from' | 'to'>,
  { start, end }: { start: string; end: string }
): boolean => Date.parse(to) > Date.parse(start) && Date.parse(from) < Date.parse(end);

/**
 * The part of a selection the time range covers: the window the trace groups are counted
 * over, and so the one a link out of the table has to open.
 */
export const clipSelectionToRange = (
  selection: LatencyMapSelection,
  { start, end }: { start: string; end: string }
): LatencyMapSelection => ({
  ...selection,
  from: Date.parse(selection.from) < Date.parse(start) ? start : selection.from,
  to: Date.parse(selection.to) > Date.parse(end) ? end : selection.to,
});

/** Whether the map narrows the trace groups to the failed traces: its filter or its region. */
export const isFailedOnly = ({ selection, failedOnly }: LatencyMapState): boolean =>
  failedOnly || Boolean(selection?.failedOnly);

/**
 * The kuery of a link out of the table: the page's own, and the failed traces alone where the
 * map narrows the table to them, so that the page the link opens lists the same traces.
 */
export const getDrilldownKuery = (kuery: string, failedOnly: boolean): string =>
  failedOnly
    ? mergeKueries([kuery ? `(${kuery})` : '', `${EVENT_OUTCOME} : "${EventOutcome.failure}"`])
    : kuery;

/** The selection params of `GET /internal/apm/traces`: durations in microseconds. */
export interface TraceSelectionParams {
  selectionStart?: string;
  selectionEnd?: string;
  selectionMinDuration?: number;
  selectionMaxDuration?: number;
  selectionFailedOnly?: boolean;
}

/** What the trace groups request takes from the map's state. Nothing without a selection. */
export const getTraceSelectionParams = ({
  selection,
  failedOnly,
}: LatencyMapState): TraceSelectionParams => ({
  ...(selection
    ? {
        selectionStart: selection.from,
        selectionEnd: selection.to,
        selectionMinDuration: selection.minDuration / NS_PER_US,
        selectionMaxDuration: selection.maxDuration / NS_PER_US,
      }
    : {}),
  ...(isFailedOnly({ selection, failedOnly }) ? { selectionFailedOnly: true } : {}),
});

/** A selection as the time range and the duration range of a drill-down, in microseconds. */
export interface SelectionDrilldown {
  rangeFrom: string;
  rangeTo: string;
  sampleRangeFrom: number;
  sampleRangeTo: number;
}

/**
 * Where a link out of the table lands for a selection: its window as the time range and its
 * durations as the sample range other pages and Discover already read. The range starts at
 * one microsecond at least: those readers take zero for no range at all. The selection ends
 * before `to`, while those pages read the end of the range as inclusive: it ends 1 ms earlier.
 */
export const getSelectionDrilldown = (selection: LatencyMapSelection): SelectionDrilldown => ({
  rangeFrom: selection.from,
  rangeTo: new Date(new Date(selection.to).getTime() - 1).toISOString(),
  sampleRangeFrom: Math.max(1, Math.floor(selection.minDuration / NS_PER_US)),
  sampleRangeTo: Math.ceil(selection.maxDuration / NS_PER_US),
});
