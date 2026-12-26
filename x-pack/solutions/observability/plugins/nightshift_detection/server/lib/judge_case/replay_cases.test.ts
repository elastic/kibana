/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import { wrapReading } from '../signals/wrap_reading';
import type { DetectionSignalReading } from '../strategies/types';
import { replayCases } from './replay_cases';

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

describe('replayCases', () => {
  const now = SCHEDULED_MINUTE + 90 * 60_000 + 30_000;

  it('builds a new_event case per signal, in order, naming the signal and its age', () => {
    const signals = [createSignal('checkout'), createSignal('cart')];

    const entries = replayCases({ signals, now });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      group_hash: signals[0].group_hash,
      bucket_start: 60_000,
      title: 'checkout errors',
      age_minutes: 90,
      case: { kind: 'new_event', evidence: [{ id: 'E1', query: 'FROM checkout' }] },
    });
    expect(entries[1]).toMatchObject({ title: 'cart errors' });
  });

  it('reports the size of the serialized case in characters, not bytes', () => {
    const [entry] = replayCases({ signals: [createSignal('café')], now });

    if (!('case' in entry)) {
      throw new Error('expected a case entry');
    }
    const serialized = JSON.stringify(entry.case);
    expect(entry.size_chars).toBe(serialized.length);
    expect(entry.size_chars).toBeLessThan(Buffer.byteLength(serialized));
  });

  it('leaves the age out when the signal has no timestamp that parses', () => {
    const signal = createSignal('checkout');
    delete signal.scheduled_timestamp;
    delete signal['@timestamp'];

    const [entry] = replayCases({ signals: [signal], now });

    expect(entry).not.toHaveProperty('age_minutes');
  });

  it('reports a case that throws on its entry and goes on with the next', () => {
    const signal = createSignal('broken');
    const broken = {
      ...signal,
      data: { ...signal.data, entity: undefined },
    } as unknown as DetectionSignal;

    const entries = replayCases({ signals: [broken, createSignal('checkout')], now });

    expect(entries[0]).toMatchObject({ title: 'broken errors', error: expect.any(String) });
    expect(entries[1]).toMatchObject({ title: 'checkout errors', case: { kind: 'new_event' } });
  });

  it('returns no entries for no signals', () => {
    expect(replayCases({ signals: [], now })).toEqual([]);
  });
});
