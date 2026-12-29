/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import {
  getDrilldownKuery,
  clipSelectionToRange,
  getSelectionDrilldown,
  getTraceSelectionParams,
  isFailedOnly,
  isSelectionInRange,
  omitLatencyMapQuery,
  parseLatencyMapQuery,
  toLatencyMapQuery,
} from './latency_map_query';

const selection: LatencyMapSelection = {
  from: '2026-01-01T10:05:00.000Z',
  to: '2026-01-01T10:10:00.000Z',
  minDuration: 1_000_000_000,
  maxDuration: 3_162_277_660.1683793,
};

const selectionQuery = {
  latencyMapFrom: selection.from,
  latencyMapTo: selection.to,
  latencyMapMinDuration: '1000000000',
  latencyMapMaxDuration: '3162277660.1683793',
};

describe('parseLatencyMapQuery', () => {
  it('reads nothing from a query without the params of the map', () => {
    expect(parseLatencyMapQuery({})).toEqual({ failedOnly: false });
  });

  it('reads a selection', () => {
    expect(parseLatencyMapQuery(selectionQuery)).toEqual({ selection, failedOnly: false });
  });

  it('reads a selection of failed traces apart from the errors filter', () => {
    expect(
      parseLatencyMapQuery({ ...selectionQuery, latencyMapSelectionFailedOnly: 'true' })
    ).toEqual({ selection: { ...selection, failedOnly: true }, failedOnly: false });

    expect(parseLatencyMapQuery({ ...selectionQuery, latencyMapFailedOnly: 'true' })).toEqual({
      selection,
      failedOnly: true,
    });
  });

  it('reads the errors filter without a selection', () => {
    expect(parseLatencyMapQuery({ latencyMapFailedOnly: 'true' })).toEqual({ failedOnly: true });
    expect(parseLatencyMapQuery({ latencyMapFailedOnly: 'yes' })).toEqual({ failedOnly: false });
  });

  it('reads a selection from the fastest trace up, whose least duration is zero', () => {
    expect(
      parseLatencyMapQuery({ ...selectionQuery, latencyMapMinDuration: '0' }).selection
    ).toEqual({ ...selection, minDuration: 0 });
  });

  it.each([
    ['a missing start', { latencyMapFrom: undefined }],
    ['a missing end', { latencyMapTo: undefined }],
    ['a missing least duration', { latencyMapMinDuration: undefined }],
    ['a missing greatest duration', { latencyMapMaxDuration: undefined }],
    ['an empty duration', { latencyMapMinDuration: '' }],
    ['a start that is not a time', { latencyMapFrom: 'yesterday' }],
    ['an end that is not a time', { latencyMapTo: 'now' }],
    ['a duration that is not a number', { latencyMapMaxDuration: '3s' }],
    ['a negative duration', { latencyMapMinDuration: '-1' }],
    ['an infinite duration', { latencyMapMaxDuration: 'Infinity' }],
    ['a reversed window', { latencyMapFrom: selection.to, latencyMapTo: selection.from }],
    ['an empty window', { latencyMapTo: selection.from }],
    [
      'reversed durations',
      { latencyMapMinDuration: '3162277660', latencyMapMaxDuration: '1000000000' },
    ],
    ['an empty duration range', { latencyMapMaxDuration: '1000000000' }],
  ])('reads no selection from %s', (_, override) => {
    expect(parseLatencyMapQuery({ ...selectionQuery, ...override })).toEqual({
      failedOnly: false,
    });
  });

  it('gives the times as the map does, whatever the format they were written in', () => {
    expect(
      parseLatencyMapQuery({
        ...selectionQuery,
        latencyMapFrom: '2026-01-01T11:05:00+01:00',
        latencyMapTo: '2026-01-01T10:10:00Z',
      }).selection
    ).toEqual(selection);
  });
});

describe('toLatencyMapQuery', () => {
  it('writes a selection the way it is read', () => {
    const state = { selection: { ...selection, failedOnly: true }, failedOnly: true };
    expect(parseLatencyMapQuery(toLatencyMapQuery(state))).toEqual(state);
  });

  it('keeps a duration to the last digit', () => {
    const written = toLatencyMapQuery({ selection, failedOnly: false });
    expect(Number(written.latencyMapMaxDuration)).toBe(selection.maxDuration);
  });

  it('names every param, so that those not set are removed from the URL', () => {
    expect(toLatencyMapQuery({ failedOnly: false })).toEqual({
      latencyMapFrom: undefined,
      latencyMapTo: undefined,
      latencyMapMinDuration: undefined,
      latencyMapMaxDuration: undefined,
      latencyMapSelectionFailedOnly: undefined,
      latencyMapFailedOnly: undefined,
    });
  });
});

describe('omitLatencyMapQuery', () => {
  it('leaves the rest of the query as it is', () => {
    expect(
      omitLatencyMapQuery({
        ...selectionQuery,
        latencyMapSelectionFailedOnly: 'true',
        latencyMapFailedOnly: 'true',
        kuery: 'service.name: "frontend"',
        rangeFrom: 'now-15m',
      })
    ).toEqual({ kuery: 'service.name: "frontend"', rangeFrom: 'now-15m' });
  });
});

describe('isSelectionInRange', () => {
  const inRange = (start: string, end: string) => isSelectionInRange(selection, { start, end });

  it('keeps a selection inside the range', () => {
    expect(inRange('2026-01-01T10:00:00.000Z', '2026-01-01T10:15:00.000Z')).toBe(true);
  });

  it('keeps a selection the range covers in part', () => {
    expect(inRange('2026-01-01T10:08:00.000Z', '2026-01-01T10:23:00.000Z')).toBe(true);
    expect(inRange('2026-01-01T09:50:00.000Z', '2026-01-01T10:06:00.000Z')).toBe(true);
  });

  it('drops a selection the range has left behind, even by a moment', () => {
    expect(inRange('2026-01-01T10:10:00.000Z', '2026-01-01T10:25:00.000Z')).toBe(false);
    expect(inRange('2026-01-01T10:10:30.000Z', '2026-01-01T10:25:30.000Z')).toBe(false);
    expect(inRange('2026-01-01T10:11:00.000Z', '2026-01-01T10:26:00.000Z')).toBe(false);
    expect(inRange('2026-01-01T09:00:00.000Z', '2026-01-01T10:04:00.000Z')).toBe(false);
  });
});

describe('getTraceSelectionParams', () => {
  it('adds nothing to the request without a selection', () => {
    expect(getTraceSelectionParams({ failedOnly: false })).toEqual({});
  });

  it('gives the durations of a selection in microseconds', () => {
    expect(getTraceSelectionParams({ selection, failedOnly: false })).toEqual({
      selectionStart: selection.from,
      selectionEnd: selection.to,
      selectionMinDuration: 1_000_000,
      selectionMaxDuration: selection.maxDuration / 1000,
    });
  });

  it('asks for the failed traces alone with the errors filter, with or without a region', () => {
    expect(getTraceSelectionParams({ failedOnly: true })).toEqual({ selectionFailedOnly: true });
    expect(getTraceSelectionParams({ selection, failedOnly: true }).selectionFailedOnly).toBe(true);
  });

  it('asks for the failed traces alone when the selection is of failed traces', () => {
    expect(
      getTraceSelectionParams({ selection: { ...selection, failedOnly: true }, failedOnly: false })
        .selectionFailedOnly
    ).toBe(true);
  });
});

describe('clipSelectionToRange', () => {
  it('keeps a selection the range covers whole', () => {
    expect(
      clipSelectionToRange(selection, {
        start: '2026-01-01T10:00:00.000Z',
        end: '2026-01-01T10:15:00.000Z',
      })
    ).toEqual(selection);
  });

  it('cuts a selection to the part the range covers', () => {
    expect(
      clipSelectionToRange(selection, {
        start: '2026-01-01T10:08:00.000Z',
        end: '2026-01-01T10:23:00.000Z',
      })
    ).toEqual({ ...selection, from: '2026-01-01T10:08:00.000Z' });
    expect(
      clipSelectionToRange(selection, {
        start: '2026-01-01T09:50:00.000Z',
        end: '2026-01-01T10:06:00.000Z',
      })
    ).toEqual({ ...selection, to: '2026-01-01T10:06:00.000Z' });
  });
});

describe('getSelectionDrilldown', () => {
  it('gives the window, its end exclusive, as the time range and whole microseconds around the durations', () => {
    expect(getSelectionDrilldown(selection)).toEqual({
      rangeFrom: selection.from,
      rangeTo: '2026-01-01T10:09:59.999Z',
      sampleRangeFrom: 1_000_000,
      sampleRangeTo: 3_162_278,
    });
  });

  it('starts at one microsecond for a selection from the fastest trace up', () => {
    expect(getSelectionDrilldown({ ...selection, minDuration: 0 }).sampleRangeFrom).toBe(1);
  });
});

describe('isFailedOnly', () => {
  it('is the errors filter, or a region of failed traces', () => {
    expect(isFailedOnly({ failedOnly: false })).toBe(false);
    expect(isFailedOnly({ failedOnly: true })).toBe(true);
    expect(isFailedOnly({ selection, failedOnly: false })).toBe(false);
    expect(isFailedOnly({ selection: { ...selection, failedOnly: true }, failedOnly: false })).toBe(
      true
    );
  });
});

describe('getDrilldownKuery', () => {
  it('is the kuery as it is while the failed traces are not alone', () => {
    expect(getDrilldownKuery('service.name: cart', false)).toBe('service.name: cart');
    expect(getDrilldownKuery('', false)).toBe('');
  });

  it('adds the failed outcome, and keeps an or of the page inside its own parentheses', () => {
    expect(getDrilldownKuery('a: 1 or b: 2', true)).toBe(
      '(a: 1 or b: 2) AND event.outcome : "failure"'
    );
    expect(getDrilldownKuery('', true)).toBe('event.outcome : "failure"');
  });
});
