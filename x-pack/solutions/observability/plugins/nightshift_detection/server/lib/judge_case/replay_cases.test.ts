/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import { wrapReading } from '../signals/wrap_reading';
import type { DetectionSignalReading } from '../strategies/types';
import type { EvidenceReader } from './evidence_reader';
import type { ReadEvidenceResult } from './evidence_types';
import { replayCases } from './replay_cases';

const FOUND: ReadEvidenceResult = {
  result: 'found',
  kind: 'computed',
  rows: [{ n: 1 }],
  rows_truncated: false,
  cells_truncated: false,
};

const SCHEDULED_MINUTE = Date.parse('2026-11-30T10:00:00.000Z');

const createSignal = (name: string): DetectionSignal => {
  const reading: DetectionSignalReading = {
    status: 'breached',
    fingerprint: name,
    entity: { type: 'service', name },
    bucket_start: 60_000,
    bucket_end: 120_000,
    value: 1,
    unit: 'count',
    title: `${name} errors`,
    description: 'More errors than usual',
    importance: 60,
    evidence_esql: `FROM ${name}`,
    role: 'primary',
    compare_with_normal: false,
    details: {},
  };
  const result = wrapReading({
    reading,
    strategyId: 'known_failures',
    strategyVersion: 1,
    spaceId: 'default',
    scheduledMinute: SCHEDULED_MINUTE,
  });
  if (result.dropped) {
    throw new Error(result.note);
  }
  return result.signal;
};

const createReader = (read: (query: string) => Promise<ReadEvidenceResult>): EvidenceReader => ({
  read,
  stats: () => ({ max_queries: 40, started: 0, skipped: 0 }),
});

describe('replayCases', () => {
  const now = SCHEDULED_MINUTE + 90 * 60_000 + 30_000;

  it('builds a new_event case per signal, in order, naming the signal and its age', async () => {
    const signals = [createSignal('checkout'), createSignal('cart')];

    const entries = await replayCases({
      signals,
      reader: createReader(async () => FOUND),
      now,
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      group_hash: signals[0].group_hash,
      bucket_start: 60_000,
      title: 'checkout errors',
      age_minutes: 90,
      evidence_status: { found: 1, empty: 0, error: 0, skipped: 0 },
      case: { kind: 'new_event' },
    });
    expect(entries[1]).toMatchObject({ title: 'cart errors' });
  });

  it('reports the size of the serialized case in characters, not bytes', async () => {
    const [entry] = await replayCases({
      signals: [createSignal('café')],
      reader: createReader(async () => FOUND),
      now,
    });

    if (!('case' in entry)) {
      throw new Error('expected a case entry');
    }
    const serialized = JSON.stringify(entry.case);
    expect(entry.size_chars).toBe(serialized.length);
    expect(entry.size_chars).toBeLessThan(Buffer.byteLength(serialized));
    expect(entry.diagnostics.budget).toMatchObject({ over_budget: false });
  });

  it('serves every signal from one reader, in order, so its query cap spans the run', async () => {
    let reads = 0;
    const reader = createReader(async () => {
      reads += 1;
      return reads > 2 ? { result: 'skipped', reason: 'query_cap' } : FOUND;
    });

    const entries = await replayCases({
      signals: [createSignal('a'), createSignal('b'), createSignal('c')],
      reader,
      now,
    });

    expect(
      entries.map((entry) => ('evidence_status' in entry ? entry.evidence_status : undefined))
    ).toEqual([
      { found: 1, empty: 0, error: 0, skipped: 0 },
      { found: 1, empty: 0, error: 0, skipped: 0 },
      { found: 0, empty: 0, error: 0, skipped: 1 },
    ]);
  });

  it('keeps a case whose evidence is empty, errored or skipped, with its status', async () => {
    const results: Record<string, ReadEvidenceResult> = {
      'FROM empty': { result: 'empty' },
      'FROM failed': { result: 'error', reason: 'query_failed', message: 'bad query' },
      'FROM capped': { result: 'skipped', reason: 'query_cap' },
    };

    const entries = await replayCases({
      signals: [createSignal('empty'), createSignal('failed'), createSignal('capped')],
      reader: createReader(async (query) => results[query]),
      now,
    });

    expect(
      entries.map((entry) => ('evidence_status' in entry ? entry.evidence_status : undefined))
    ).toEqual([
      { found: 0, empty: 1, error: 0, skipped: 0 },
      { found: 0, empty: 0, error: 1, skipped: 0 },
      { found: 0, empty: 0, error: 0, skipped: 1 },
    ]);
  });

  it('writes a documents item with its column names and no values, and counts it as found', async () => {
    const [entry] = await replayCases({
      signals: [createSignal('checkout')],
      reader: createReader(async () => ({
        result: 'found',
        kind: 'documents',
        rows: [{ '@timestamp': '2026-11-30T10:00:59.123Z', message: 'seeded message' }],
        rows_truncated: false,
        cells_truncated: false,
      })),
      now,
    });

    expect(entry).toMatchObject({ evidence_status: { found: 1, empty: 0, error: 0, skipped: 0 } });
    const serialized = JSON.stringify(entry);
    expect(serialized).toContain('"columns":["@timestamp","message"]');
    expect(serialized).not.toContain('seeded');
    expect(serialized).not.toContain('2026-11-30T10:00:59.123Z');
  });

  it('leaves the age out when the signal has no timestamp that parses', async () => {
    const signal = createSignal('checkout');
    delete signal.scheduled_timestamp;
    delete signal['@timestamp'];

    const [entry] = await replayCases({
      signals: [signal],
      reader: createReader(async () => FOUND),
      now,
    });

    expect(entry).not.toHaveProperty('age_minutes');
  });

  it('reports a case that throws on its entry and goes on with the next', async () => {
    const entries = await replayCases({
      signals: [createSignal('broken'), createSignal('checkout')],
      reader: createReader(async (query) => {
        if (query === 'FROM broken') {
          throw new Error('reader failed');
        }
        return FOUND;
      }),
      now,
    });

    expect(entries[0]).toMatchObject({ title: 'broken errors', error: 'reader failed' });
    expect(entries[1]).toMatchObject({ title: 'checkout errors', case: { kind: 'new_event' } });
  });

  it('returns no entries for no signals', async () => {
    await expect(
      replayCases({ signals: [], reader: createReader(async () => FOUND), now })
    ).resolves.toEqual([]);
  });
});
