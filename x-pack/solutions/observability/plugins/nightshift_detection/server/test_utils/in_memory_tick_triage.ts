/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../common/detection_signal';
import type { ScheduledTriage } from '../lib/triage/scheduled_triage';
import type { InMemorySignalStore } from './in_memory_signal_store';

export function createInMemoryTickTriage({
  store,
  rejects,
  onEnqueue,
}: {
  store: InMemorySignalStore;
  rejects?: (signal: DetectionSignal) => boolean;
  onEnqueue?: () => void;
}): Pick<ScheduledTriage, 'enqueue' | 'run'> {
  const queued: DetectionSignal[] = [];
  return {
    async enqueue(signals) {
      queued.push(...signals.filter((signal) => !rejects?.(signal)));
      onEnqueue?.();
      const rejected = signals.find((signal) => rejects?.(signal));
      if (rejected) {
        throw new Error(`${rejected.data.fingerprint}: rejected by the test`);
      }
    },
    async run({ triager }) {
      const signals = queued.splice(0);
      await store.write(signals);
      return {
        events: { opened: 0, changed: 0, closed: 0 },
        waiting: 0,
        outcomes: {},
        publishedSignals: signals.map(({ data, status }) => ({
          strategy: data.strategy,
          bucketStart: data.bucket_start,
          breached: status === 'breached',
        })),
        triager,
      };
    },
  };
}
