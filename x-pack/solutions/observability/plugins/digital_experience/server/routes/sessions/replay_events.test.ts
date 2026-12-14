/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { deflateSync } from 'zlib';
import {
  MAX_EVENT_BYTES,
  groupByEvent,
  isComplete,
  toEvent,
  toRecord,
  type ReplayRecord,
} from './replay_events';

const record = (overrides: Partial<ReplayRecord> = {}): ReplayRecord => ({
  segmentId: 'segment-a',
  sequence: 0,
  chunkIndex: 0,
  chunkCount: 1,
  packed: false,
  body: JSON.stringify({ type: 4, timestamp: 1, data: {} }),
  sort: [],
  ...overrides,
});

describe('replay events', () => {
  describe('toRecord', () => {
    it('reads the placement of a record, defaulting an unchunked one', () => {
      expect(
        toRecord({
          _index: 'logs-rum.replay.otel-default',
          sort: [1, 'segment-a', 3, 0],
          fields: {
            message: ['{}'],
            'attributes.elastic.replay.segment.id': ['segment-a'],
            'attributes.elastic.replay.sequence': [3],
          },
        })
      ).toEqual({
        segmentId: 'segment-a',
        sequence: 3,
        chunkIndex: 0,
        chunkCount: 1,
        packed: false,
        body: '{}',
        sort: [1, 'segment-a', 3, 0],
      });
    });

    it('returns null for a hit that cannot be placed in a recording', () => {
      expect(toRecord({ _index: 'x', sort: [1], fields: { message: ['{}'] } })).toBeNull();
    });
  });

  describe('groupByEvent', () => {
    it('groups neighbouring records of one event and separates events and segments', () => {
      const groups = groupByEvent([
        record({ sequence: 0, chunkIndex: 0, chunkCount: 2 }),
        record({ sequence: 0, chunkIndex: 1, chunkCount: 2 }),
        record({ sequence: 1 }),
        record({ segmentId: 'segment-b', sequence: 1 }),
      ]);
      expect(groups.map((group) => group.length)).toEqual([2, 1, 1]);
    });

    it('keeps a chunk once when its record was delivered twice', () => {
      const groups = groupByEvent([
        record({ sequence: 0, chunkIndex: 0, chunkCount: 2 }),
        record({ sequence: 0, chunkIndex: 0, chunkCount: 2 }),
        record({ sequence: 0, chunkIndex: 1, chunkCount: 2 }),
        record({ sequence: 0, chunkIndex: 1, chunkCount: 2 }),
      ]);

      expect(groups).toHaveLength(1);
      expect(isComplete(groups[0])).toBe(true);
    });
  });

  describe('isComplete', () => {
    it('requires every chunk, in order', () => {
      const first = record({ chunkIndex: 0, chunkCount: 2 });
      const second = record({ chunkIndex: 1, chunkCount: 2 });
      expect(isComplete([first, second])).toBe(true);
      expect(isComplete([first])).toBe(false);
      expect(isComplete([second, second])).toBe(false);
    });
  });

  describe('toEvent', () => {
    it('parses a plain event, joining its chunks', () => {
      const body = JSON.stringify({ type: 2, timestamp: 5, data: { node: 1 } });
      const event = toEvent([
        record({ chunkIndex: 0, chunkCount: 2, body: body.slice(0, 10) }),
        record({ chunkIndex: 1, chunkCount: 2, body: body.slice(10) }),
      ]);
      expect(event?.event).toEqual({ type: 2, timestamp: 5, data: { node: 1 } });
    });

    it('inflates a packed event and strips the packer mark', () => {
      const packed = deflateSync(
        JSON.stringify({ type: 3, timestamp: 9, data: {}, v: 'v1' })
      ).toString('latin1');
      expect(toEvent([record({ packed: true, body: packed })])?.event).toEqual({
        type: 3,
        timestamp: 9,
        data: {},
      });
    });

    it.each([
      ['malformed JSON', '{'],
      ['a non-object', '[1]'],
      ['an object without a type and timestamp', '{"a":1}'],
    ])('returns null for %s', (_name, body) => {
      expect(toEvent([record({ body })])).toBeNull();
    });

    it('returns null for a packed body that does not inflate', () => {
      expect(toEvent([record({ packed: true, body: 'not deflated' })])).toBeNull();
    });

    it('returns null for a packed body that inflates past the size limit', () => {
      const bomb = deflateSync(
        Buffer.from(`{"type":3,"timestamp":1,"pad":"${'a'.repeat(MAX_EVENT_BYTES)}"}`)
      ).toString('latin1');

      expect(bomb.length).toBeLessThan(MAX_EVENT_BYTES / 100);
      expect(toEvent([record({ packed: true, body: bomb })])).toBeNull();
    });

    it('returns null for a body stored larger than the size limit', () => {
      const chunks = [
        record({ chunkIndex: 0, chunkCount: 2, body: 'x'.repeat(MAX_EVENT_BYTES) }),
        record({ chunkIndex: 1, chunkCount: 2, body: 'x' }),
      ];

      expect(toEvent(chunks)).toBeNull();
    });

    it('reports the size of the JSON it read', () => {
      const body = JSON.stringify({ type: 3, timestamp: 1, data: {} });

      expect(toEvent([record({ body })])?.bytes).toBe(body.length);
    });
  });
});
