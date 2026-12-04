/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLSearchResponse } from '@kbn/es-types';
import { ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD } from '../../../common/domain/entity_content_hash';
import { clearStoredContentHash, detectRowChanges } from './change_detection';

const COLUMNS: ESQLSearchResponse['columns'] = [
  { name: '@timestamp', type: 'date' },
  { name: 'entity.id', type: 'keyword' },
  { name: 'entity.hashedId', type: 'keyword' },
  { name: 'entity.lifecycle.last_seen', type: 'date' },
  { name: 'host.name', type: 'keyword' },
  { name: 'host.ip', type: 'keyword' },
  { name: ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD, type: 'keyword' },
  { name: 'stored_timestamp', type: 'date' },
  { name: 'stored_last_seen', type: 'date' },
];

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-01T11:00:00.000Z';

interface RowInput {
  id: string;
  timestamp?: string;
  name?: string | null;
  ips?: string[];
  storedHash?: string | null;
  storedTimestamp?: string | null;
}

const row = ({
  id,
  timestamp = T1,
  name = 'web-1',
  ips = ['10.0.0.1'],
  storedHash = null,
  storedTimestamp = null,
}: RowInput): ESQLSearchResponse['values'][number] => [
  timestamp,
  `host:${id}`,
  `hashed-${id}`,
  timestamp,
  name,
  ips,
  storedHash,
  storedTimestamp,
  storedTimestamp,
];

const page = (...rows: RowInput[]): ESQLSearchResponse => ({
  columns: COLUMNS,
  values: rows.map(row),
});

const hashIdx = COLUMNS.findIndex(
  ({ name }) => name === ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD
);

/** The hash the plan computes for a row: what a previous full write would have stored. */
const storedHashOf = (input: RowInput): string =>
  detectRowChanges({ esqlResponse: page(input) }).rowsToWrite.values[0][hashIdx] as string;

const plan = (esqlResponse: ESQLSearchResponse) => detectRowChanges({ esqlResponse });

describe('detectRowChanges', () => {
  describe('which rows need a write', () => {
    it('writes an entity that has no stored document yet, with its hash', () => {
      const { rowsToWrite, timestampUpdates, counts } = plan(page({ id: 'a' }));

      expect(counts).toEqual({
        contentChanged: 1,
        unchanged: 0,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
      expect(timestampUpdates).toEqual([]);
      expect(rowsToWrite.values).toHaveLength(1);
      expect(rowsToWrite.values[0][hashIdx]).toEqual(expect.any(String));
    });

    it('writes an entity stored before hashes existed (no stored hash), once', () => {
      const { counts } = plan(page({ id: 'a', storedHash: null, storedTimestamp: T1 }));

      expect(counts).toEqual({
        contentChanged: 1,
        unchanged: 0,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
    });

    it('writes an entity whose content changed', () => {
      const storedHash = storedHashOf({ id: 'a', name: 'web-1' });

      const { counts } = plan(
        page({ id: 'a', name: 'web-renamed', storedHash, storedTimestamp: T1 })
      );

      expect(counts).toEqual({
        contentChanged: 1,
        unchanged: 0,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
    });

    it('skips an entity identical to the stored one, timestamps included', () => {
      const storedHash = storedHashOf({ id: 'a' });

      const { rowsToWrite, timestampUpdates, counts } = plan(
        page({ id: 'a', storedHash, storedTimestamp: T1 })
      );

      expect(counts).toEqual({
        contentChanged: 0,
        unchanged: 1,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
      expect(rowsToWrite.values).toEqual([]);
      expect(timestampUpdates).toEqual([]);
    });

    it('only updates the timestamps of an entity with the same content and newer timestamps', () => {
      const storedHash = storedHashOf({ id: 'a' });

      const { rowsToWrite, timestampUpdates, counts } = plan(
        page({ id: 'a', timestamp: T2, storedHash, storedTimestamp: T1 })
      );

      expect(counts).toEqual({
        contentChanged: 0,
        unchanged: 0,
        unchangedWithinWindow: 0,
        timestampOnly: 1,
      });
      expect(rowsToWrite.values).toEqual([]);
      expect(timestampUpdates).toEqual([{ id: 'hashed-a', timestamp: T2, lastSeen: T2 }]);
    });

    it('does not write older timestamps back when a manual window re-reads old logs', () => {
      const storedHash = storedHashOf({ id: 'a' });

      const { counts, timestampUpdates } = plan(
        page({ id: 'a', timestamp: T1, storedHash, storedTimestamp: T2 })
      );

      expect(counts).toEqual({
        contentChanged: 0,
        unchanged: 1,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
      expect(timestampUpdates).toEqual([]);
    });

    it('splits a mixed page by group', () => {
      const same = storedHashOf({ id: 'same' });
      const moved = storedHashOf({ id: 'moved' });

      const { rowsToWrite, timestampUpdates, counts } = plan(
        page(
          { id: 'new' },
          { id: 'same', storedHash: same, storedTimestamp: T1 },
          { id: 'moved', timestamp: T2, storedHash: moved, storedTimestamp: T1 }
        )
      );

      expect(counts).toEqual({
        contentChanged: 1,
        unchanged: 1,
        unchangedWithinWindow: 0,
        timestampOnly: 1,
      });
      expect(rowsToWrite.values.map(([, id]) => id)).toEqual(['host:new']);
      expect(timestampUpdates.map(({ id }) => id)).toEqual(['hashed-moved']);
    });
  });

  describe('bounded staleness of the stored timestamps', () => {
    const minutesAfter = (minutes: number) =>
      new Date(Date.parse(T1) + minutes * 60_000).toISOString();

    const classify = (newer: string) => {
      const storedHash = storedHashOf({ id: 'a' });
      return plan(page({ id: 'a', timestamp: newer, storedHash, storedTimestamp: T1 }));
    };

    it('skips a row newer than the stored one by less than the window, without a write', () => {
      const { counts, rowsToWrite, timestampUpdates } = classify(minutesAfter(4));

      expect(counts).toEqual({
        contentChanged: 0,
        unchanged: 0,
        unchangedWithinWindow: 1,
        timestampOnly: 0,
      });
      expect(rowsToWrite.values).toEqual([]);
      expect(timestampUpdates).toEqual([]);
    });

    it.each([5, 6, 60])(
      'only updates the timestamps of a row newer by %i minutes, the window or more',
      (minutes) => {
        const { counts, timestampUpdates } = classify(minutesAfter(minutes));

        expect(counts).toEqual({
          contentChanged: 0,
          unchanged: 0,
          unchangedWithinWindow: 0,
          timestampOnly: 1,
        });
        expect(timestampUpdates).toHaveLength(1);
      }
    );

    it('counts a true no-op as unchanged, apart from the rows unchanged within the window', () => {
      const { counts } = classify(T1);

      expect(counts).toEqual({
        contentChanged: 0,
        unchanged: 1,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
    });

    it('skips a row older than the stored one', () => {
      const { counts } = classify(minutesAfter(-30));

      expect(counts).toEqual({
        contentChanged: 0,
        unchanged: 1,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
    });

    it('never lets the window hide a content change', () => {
      const storedHash = storedHashOf({ id: 'a', name: 'web-1' });

      const { counts } = plan(
        page({
          id: 'a',
          name: 'web-renamed',
          timestamp: minutesAfter(1),
          storedHash,
          storedTimestamp: T1,
        })
      );

      expect(counts).toEqual({
        contentChanged: 1,
        unchanged: 0,
        unchangedWithinWindow: 0,
        timestampOnly: 0,
      });
    });
  });

  describe('what the hash covers', () => {
    it('ignores the order of multi-valued fields and fields that are null', () => {
      const first = storedHashOf({ id: 'a', ips: ['10.0.0.1', '10.0.0.2'], name: null });
      const second = storedHashOf({ id: 'a', ips: ['10.0.0.2', '10.0.0.1'], name: null });

      expect(second).toEqual(first);
    });

    it('does not depend on the timestamps, the id, or the stored hash itself', () => {
      const base = storedHashOf({ id: 'a', timestamp: T1 });

      expect(storedHashOf({ id: 'a', timestamp: T2 })).toEqual(base);
      expect(storedHashOf({ id: 'a', storedHash: 'some-other-hash' })).toEqual(base);
    });

    it('changes with any content field', () => {
      expect(storedHashOf({ id: 'a', ips: ['10.0.0.9'] })).not.toEqual(storedHashOf({ id: 'a' }));
    });
  });

  it('adds the hash column when the lookup did not return one', () => {
    const withoutHash: ESQLSearchResponse = {
      columns: COLUMNS.filter(({ name }) => name !== ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD),
      values: [
        ['2026-01-01T10:00:00.000Z', 'host:a', 'hashed-a', T1, 'web-1', '10.0.0.1', null, null],
      ],
    };

    const { rowsToWrite } = plan(withoutHash);

    const names = rowsToWrite.columns.map(({ name }) => name);
    expect(names.at(-1)).toBe(ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD);
    expect(rowsToWrite.values[0].at(-1)).toEqual(expect.any(String));
  });

  it('writes every row in full when the page lacks a column the comparison needs', () => {
    const noLastSeen: ESQLSearchResponse = {
      columns: COLUMNS.filter(({ name }) => name !== 'entity.lifecycle.last_seen'),
      values: [[T1, 'host:a', 'hashed-a', 'web-1', '10.0.0.1', 'h', T1, T1]],
    };

    expect(plan(noLastSeen).counts).toEqual({
      contentChanged: 1,
      unchanged: 0,
      unchangedWithinWindow: 0,
      timestampOnly: 0,
    });
  });
});

describe('clearStoredContentHash', () => {
  it('nulls a carried-over stored hash and leaves other documents alone', () => {
    const doc = { 'host.name': 'a', [ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD]: 'old' };

    expect(clearStoredContentHash(doc)).toEqual({
      'host.name': 'a',
      [ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD]: null,
    });
    const untouched = { 'host.name': 'a' };
    expect(clearStoredContentHash(untouched)).toBe(untouched);
  });
});
