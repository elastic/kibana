/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import { getReplayedIdentity } from './replayed_identity';

const signal = (status: 'breached' | 'recovered'): DetectionSignal =>
  ({
    group_hash: 'g1',
    status,
    data: {
      strategy: 'known_failures',
      source_id: 'src-1',
      fingerprint: 'fp-1',
      role: 'primary',
      value: 4,
      bucket_start: 1_000,
      bucket_end: 61_000,
    },
  }) as unknown as DetectionSignal;

describe('getReplayedIdentity', () => {
  it('gives the series of the signal and what identity returns when no event holds it', () => {
    expect(getReplayedIdentity(signal('breached'))).toEqual({
      series: {
        group_hash: 'g1',
        strategy: 'known_failures',
        source_id: 'src-1',
        fingerprint: 'fp-1',
        status: 'breached',
        role: 'primary',
        value: 4,
      },
      result: { outcome: 'none', reason: 'no_owner' },
    });
  });

  it('says a signal that is not a breach is not one, whatever the events', () => {
    expect(getReplayedIdentity(signal('recovered')).result).toEqual({
      outcome: 'none',
      reason: expect.any(String),
    });
  });
});
