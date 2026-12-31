/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { JudgeCaseReplayEntry } from '../../../common/judge_case_replay';
import { getErrorMessage } from '../errors/get_error_message';
import { buildCase } from './build_case';
import { MINUTE_MS } from '../../../common/time';

/**
 * Builds a `new_event` case for each signal, in order. A case that fails is reported on its entry.
 * Runs no query and stores nothing.
 */
export const replayCases = ({
  signals,
  now,
}: {
  signals: DetectionSignal[];
  /** The replay's time in epoch milliseconds, to age each signal. */
  now: number;
}): JudgeCaseReplayEntry[] => {
  const entries: JudgeCaseReplayEntry[] = [];

  for (const signal of signals) {
    const { group_hash: groupHash } = signal;
    const scheduledAt = Date.parse(signal.scheduled_timestamp ?? signal['@timestamp'] ?? '');
    const ref = {
      group_hash: groupHash,
      bucket_start: signal.data.bucket_start,
      ...(signal['@timestamp'] !== undefined ? { '@timestamp': signal['@timestamp'] } : {}),
      title: signal.data.title,
      ...(Number.isNaN(scheduledAt)
        ? {}
        : { age_minutes: Math.max(0, Math.floor((now - scheduledAt) / MINUTE_MS)) }),
    };

    try {
      const { case: triagerCase, diagnostics } = buildCase({ kind: 'new_event', signal });
      entries.push({
        ...ref,
        case: triagerCase,
        diagnostics,
        size_chars: JSON.stringify(triagerCase).length,
      });
    } catch (error) {
      entries.push({ ...ref, error: getErrorMessage(error) });
    }
  }

  return entries;
};
