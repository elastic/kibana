/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  clickEvent,
  fullSnapshotEvent,
  metaEvent,
  mutationEvent,
  T0,
  toReplayEvent,
} from '../test_helpers/replay_events';
import {
  isFullSnapshotEvent,
  isMetaEvent,
  isReplayEvent,
  isUserActivityEvent,
  parseReplayEvents,
} from './replay_event_guards';

const incrementalEvent = (source: number) =>
  toReplayEvent({ type: 3, timestamp: T0, data: { source } });

describe('replay event guards', () => {
  describe('isReplayEvent', () => {
    it.each([
      ['a meta event', { type: 4, timestamp: 1, data: {} }],
      ['an asset event', { type: 7, timestamp: 1, data: {} }],
      ['an annotation event', { type: 8, timestamp: 1, data: { type: 'caption', text: 'x' } }],
      ['a dom content loaded event', { type: 0, timestamp: 1, data: {} }],
    ])('accepts %s', (_name, value) => {
      expect(isReplayEvent(value)).toBe(true);
    });

    it.each([
      ['a type past the annotation event', { type: 9, timestamp: 1, data: {} }],
      ['the synthetic marker type 99', { type: 99, timestamp: 1, data: {} }],
      ['a negative type', { type: -1, timestamp: 1, data: {} }],
      ['a missing timestamp', { type: 4, data: {} }],
      ['a non-finite timestamp', { type: 4, timestamp: Infinity, data: {} }],
      ['a string timestamp', { type: 4, timestamp: '1', data: {} }],
      ['a missing data field', { type: 4, timestamp: 1 }],
      ['a string', 'event'],
      ['null', null],
      ['undefined', undefined],
    ])('rejects %s', (_name, value) => {
      expect(isReplayEvent(value)).toBe(false);
    });
  });

  describe('parseReplayEvents', () => {
    it('keeps replay events in order and drops everything else', () => {
      const parsed = parseReplayEvents([
        { type: 4, timestamp: 1, data: { href: 'a' } },
        { type: 99, timestamp: 2, data: { name: 'replay-started' } },
        'noise',
        { type: 2, timestamp: 3, data: {} },
      ]);

      expect(parsed.map(({ type }) => type)).toEqual([4, 2]);
    });

    it('returns an empty array for non-arrays', () => {
      expect(parseReplayEvents({ type: 4 })).toEqual([]);
      expect(parseReplayEvents(undefined)).toEqual([]);
    });
  });

  describe('isUserActivityEvent', () => {
    it.each([
      ['a click', clickEvent(T0)],
      ['pointer movement', incrementalEvent(1)],
      ['scrolling', incrementalEvent(3)],
      ['typing', incrementalEvent(5)],
      ['touch movement', incrementalEvent(6)],
      ['media interaction', incrementalEvent(7)],
      ['dragging', incrementalEvent(12)],
      ['selecting text', incrementalEvent(14)],
    ])('counts %s as activity', (_name, event) => {
      expect(isUserActivityEvent(event)).toBe(true);
    });

    it.each([
      ['a page change', mutationEvent(T0)],
      ['a viewport resize', incrementalEvent(4)],
      ['a stylesheet change', incrementalEvent(8)],
      ['a canvas drawing', incrementalEvent(9)],
      ['a meta event', metaEvent(T0)],
      ['a full snapshot', fullSnapshotEvent(T0)],
    ])('does not count %s as activity', (_name, event) => {
      expect(isUserActivityEvent(event)).toBe(false);
    });
  });

  it('discriminates meta and full snapshot events', () => {
    expect(isMetaEvent(metaEvent(T0))).toBe(true);
    expect(isMetaEvent(fullSnapshotEvent(T0))).toBe(false);
    expect(isFullSnapshotEvent(fullSnapshotEvent(T0))).toBe(true);
    expect(isFullSnapshotEvent(clickEvent(T0))).toBe(false);
  });
});
