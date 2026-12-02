/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { EvidenceStatusCounts, JudgeCaseReplayEntry } from '../../../common/judge_case_replay';
import { getErrorMessage } from '../errors/get_error_message';
import { buildCase } from './build_case';
import type { EvidenceReader } from './evidence_reader';
import type { JudgeCase } from './judge_case_types';

const MINUTE_MS = 60_000;

const countEvidenceStatus = ({ evidence }: JudgeCase): EvidenceStatusCounts => ({
  // A found item has no `result`.
  found: evidence.filter(({ result }) => result === undefined).length,
  empty: evidence.filter(({ result }) => result === 'empty').length,
  error: evidence.filter(({ result }) => result === 'error').length,
  skipped: evidence.filter(({ result }) => result === 'skipped').length,
});

/**
 * Builds a `new_event` case for each signal, in order and with the
 * one reader, so the reader's cap falls on the last signals. A case that fails is reported on its
 * entry. Reads only: nothing is stored.
 */
export const replayCases = async ({
  signals,
  reader,
  now,
}: {
  signals: DetectionSignal[];
  reader: EvidenceReader;
  /** The replay's time in epoch milliseconds, to age each signal. */
  now: number;
}): Promise<JudgeCaseReplayEntry[]> => {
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
      const { case: judgeCase, diagnostics } = await buildCase({
        kind: 'new_event',
        signal,
        reader,
      });
      entries.push({
        ...ref,
        case: judgeCase,
        diagnostics,
        evidence_status: countEvidenceStatus(judgeCase),
        size_chars: JSON.stringify(judgeCase).length,
      });
    } catch (error) {
      entries.push({ ...ref, error: getErrorMessage(error) });
    }
  }

  return entries;
};
