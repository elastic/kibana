/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID } from '@kbn/alertzero-common';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import { v4 as uuidv4 } from 'uuid';

export const LOCK_INDEX = 'kbn-evals-detection-watch-rule-creation-lock';
const LOCK_ID = 'run';
/** Longer than any run, so a lock this old was left by a killed one. */
export const STALE_LOCK_MS = 6 * 60 * 60_000;

interface Lock {
  runId: string;
  owner: string;
  startedAt: string;
}

const statusOf = (err: unknown): number | undefined =>
  (err as { meta?: { statusCode?: number } })?.meta?.statusCode;

/**
 * Takes the stack for one run and returns what releases it. The suite seeds shared indices and
 * pins the shared frontier model, so a second run on the same stack would score the first run's
 * model and data. It fails instead of waiting.
 */
export const acquireStackLock = async ({
  esClient,
  log,
  owner,
  now = Date.now,
}: {
  esClient: EsClient;
  log: ToolingLog;
  owner: string;
  now?: () => number;
}): Promise<() => Promise<void>> => {
  const runId = uuidv4();
  const lock: Lock = { runId, owner, startedAt: new Date(now()).toISOString() };
  const create = () =>
    esClient.index({
      index: LOCK_INDEX,
      id: LOCK_ID,
      op_type: 'create',
      refresh: 'wait_for',
      document: lock,
    });

  try {
    await create();
  } catch (err) {
    if (statusOf(err) !== 409) {
      throw err;
    }
    const held = await esClient.get<Lock>({ index: LOCK_INDEX, id: LOCK_ID });
    const { owner: holder = 'unknown', startedAt = '' } = held._source ?? {};
    if (now() - Date.parse(startedAt) < STALE_LOCK_MS) {
      throw new Error(
        `Another rule creation eval run (${holder}, started ${startedAt}) is using this stack. ` +
          `Runs share the seeded data and the ${ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID} model, so they ` +
          `cannot overlap. Run models one after another, or delete the ${LOCK_INDEX} index if no ` +
          `run is active.`
      );
    }
    log.warning(`Taking over a stale eval lock left by ${holder} at ${startedAt}`);
    await esClient.delete({
      index: LOCK_INDEX,
      id: LOCK_ID,
      if_seq_no: held._seq_no,
      if_primary_term: held._primary_term,
    });
    await create();
  }

  return async () => {
    const held = await esClient.get<Lock>({ index: LOCK_INDEX, id: LOCK_ID }).catch(() => null);
    if (held?._source?.runId !== runId) {
      log.warning('The eval lock belongs to another run now, so it is left in place');
      return;
    }
    await esClient.delete({
      index: LOCK_INDEX,
      id: LOCK_ID,
      if_seq_no: held._seq_no,
      if_primary_term: held._primary_term,
    });
  };
};
