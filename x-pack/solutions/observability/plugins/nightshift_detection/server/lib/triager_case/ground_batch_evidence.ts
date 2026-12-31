/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { resolveEvidence } from '../grounding/scope/resolve_evidence';
import { summarizeLogs } from '../grounding/summarize/summarize_logs';
import type { SummaryOutcome } from '../grounding/types';
import type { TriagerCase, PlannedEvidence } from './triager_case_types';

type Item = PlannedEvidence;
export interface GroundingCase {
  detection_id: string;
  case: Pick<TriagerCase, 'candidates'> & { evidence: Item[] };
}

// Each summary already reads lines, series and history concurrently.
const SUMMARY_CONCURRENCY = 2;
const BATCH_TIMEOUT_MS = 20_000;
const HISTORY_TIMEOUT_MS = 15_000;
// A history must stop this long before the batch deadline, so its item still returns the lines and
// series it read instead of being dropped at the abort.
const HISTORY_MARGIN_MS = 5_000;

/** Read the first occurrence of each required item once per attachment read. */
export const groundBatchEvidence = async ({
  cases,
  esClient,
  logger,
  verify,
}: {
  cases: GroundingCase[];
  esClient: ElasticsearchClient;
  logger: Logger;
  verify?: () => Promise<void>;
}): Promise<Map<Item, SummaryOutcome>> => {
  const required = new Map<Item, string>();
  const byId = new Map(cases.map((entry) => [entry.detection_id, entry.case.evidence]));
  for (const {
    detection_id: detectionId,
    case: { evidence, candidates },
  } of cases) {
    const ids = new Set(['E1']);
    for (const { event } of candidates ?? []) {
      const first = event.members[0];
      if (first) ids.add(first.evidence_id);
    }
    for (const item of evidence) {
      if (!ids.has(item.id)) continue;
      const original = item.same_as;
      const owner = original?.detection_id ?? detectionId;
      const target = original
        ? byId.get(owner)?.find((entry) => entry.id === original.evidence_id)
        : item;
      if (target?.query) required.set(target, owner);
    }
  }

  const summaries = new Map<Item, SummaryOutcome>();
  const controller = new AbortController();
  const { signal: abortSignal } = controller;
  const startedAt = Date.now();
  const deadline = setTimeout(() => controller.abort(), BATCH_TIMEOUT_MS);
  const expired = new Promise<void>((resolve) => {
    abortSignal.addEventListener('abort', () => resolve(), { once: true });
  });
  const read = async ([item, detectionId]: [Item, string]) => {
    if (abortSignal.aborted) return;
    // The history deadline runs from when this item starts, so a queued item does not inherit the
    // time the items ahead of it spent, and it never outlasts the batch deadline less the margin.
    const historyController = new AbortController();
    const stopHistory = () => historyController.abort();
    abortSignal.addEventListener('abort', stopHistory, { once: true });
    const historyBudget = Math.min(
      HISTORY_TIMEOUT_MS,
      BATCH_TIMEOUT_MS - HISTORY_MARGIN_MS - (Date.now() - startedAt)
    );
    const historyDeadline = setTimeout(stopHistory, Math.max(0, historyBudget));
    try {
      const scope = resolveEvidence(detectionId, item);
      const result =
        'status' in scope
          ? scope
          : await summarizeLogs({
              scope,
              esClient,
              logger,
              abortSignal,
              historyAbortSignal: historyController.signal,
            });
      if (!abortSignal.aborted) summaries.set(item, result);
    } catch (error) {
      if (abortSignal.aborted) return;
      logger.warn(`Could not summarize evidence ${item.id} for detection ${detectionId}`, error);
      summaries.set(item, { status: 'error', reason: 'Evidence read failed' });
    } finally {
      abortSignal.removeEventListener('abort', stopHistory);
      clearTimeout(historyDeadline);
    }
  };
  try {
    if (verify) {
      await Promise.race([verify(), expired]);
      if (abortSignal.aborted) throw new Error('Evidence plan verification timed out');
    }
    await Promise.race([pMap([...required], read, { concurrency: SUMMARY_CONCURRENCY }), expired]);
    for (const item of required.keys()) {
      if (!summaries.has(item)) {
        summaries.set(item, { status: 'error', reason: 'Batch grounding timed out' });
      }
    }
    return summaries;
  } finally {
    clearTimeout(deadline);
  }
};
