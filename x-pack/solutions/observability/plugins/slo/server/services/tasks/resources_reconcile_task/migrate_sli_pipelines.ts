/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IngestPipeline,
  IngestPutPipelineRequest,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { omit, sortBy, sortedLastIndex } from 'lodash';
import pLimit from 'p-limit';
import {
  getLegacySliRounding,
  getSLIIndexNamePrefix,
  SLI_ROUTING_PIPELINE_NAME,
  SLO_RESOURCES_VERSION_MAJOR,
} from '../../../../common/constants';
import { getSLIRoutingProcessors } from '../../../assets/ingest_templates/sli_routing_pipeline_template';
import { isAbortError } from '../../../utils/with_deadline';

const SLI_PIPELINE_PATTERN = '.slo-observability.sli.pipeline-*';
// Fields returned by GET that ES rejects on PUT.
const SYSTEM_MANAGED_FIELDS = [
  'created_date',
  'created_date_millis',
  'modified_date',
  'modified_date_millis',
] as const;
const FULL_SCAN_SKIP_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 10;
const CONCURRENCY = 5;

export interface MigrationState {
  cursor?: string;
  lastFullScanAt?: number;
  lastScanCandidates?: number;
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Reads the migration state stored by the previous task run, ignoring malformed fields. */
export const parseMigrationState = (state: Record<string, unknown>): MigrationState => ({
  cursor: optionalString(state.cursor),
  lastFullScanAt: optionalNumber(state.lastFullScanAt),
  lastScanCandidates: optionalNumber(state.lastScanCandidates),
});

type MigrationSelection =
  | { type: 'candidate'; version: number; processorIndex: number }
  | {
      type: 'mismatch';
      version: number;
      field: 'index_name_prefix' | 'date_rounding';
      value: string | undefined;
    }
  | { type: 'not_applicable' };

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
}

interface Candidate {
  id: string;
  version: number;
}

interface RunParams {
  pageSize?: number;
  maxPages?: number;
}

/** Tells whether a per-SLO SLI pipeline still writes with its own date_index_name processor and can be migrated. */
export const selectMigrationCandidate = (pipeline: IngestPipeline): MigrationSelection => {
  const version = pipeline._meta?.version;
  if (typeof version !== 'number' || Math.floor(version) !== SLO_RESOURCES_VERSION_MAJOR) {
    return { type: 'not_applicable' };
  }

  const processors = pipeline.processors ?? [];
  const processorIndex = processors.findIndex(
    (processor) => processor?.date_index_name !== undefined
  );
  if (processorIndex === -1) {
    return { type: 'not_applicable' };
  }

  // A pipeline writing elsewhere than its version did would have its legacy data moved by the routing pipeline.
  const { index_name_prefix: prefix, date_rounding: rounding } =
    processors[processorIndex]?.date_index_name ?? {};
  if (prefix !== getSLIIndexNamePrefix(version)) {
    return { type: 'mismatch', version, field: 'index_name_prefix', value: prefix };
  }
  if (rounding !== getLegacySliRounding(version)) {
    return { type: 'mismatch', version, field: 'date_rounding', value: rounding };
  }

  return { type: 'candidate', version, processorIndex };
};

/** Replaces the date_index_name processor of a per-SLO SLI pipeline with the routing processors of its version. */
export const patchSliPipeline = (
  id: string,
  pipeline: IngestPipeline,
  { version, processorIndex }: { version: number; processorIndex: number }
): IngestPutPipelineRequest => ({
  ...omit(pipeline, SYSTEM_MANAGED_FIELDS),
  id,
  processors: (pipeline.processors ?? []).flatMap((processor, index) =>
    index === processorIndex ? getSLIRoutingProcessors(version) : [processor]
  ),
});

/** Migrates per-SLO SLI pipelines to the shared routing pipeline, resuming from the cursor of the previous run. */
export const migrateSliPipelines = async (
  state: MigrationState,
  { now, ...deps }: Dependencies & { now: Date },
  { pageSize = DEFAULT_PAGE_SIZE, maxPages = DEFAULT_MAX_PAGES }: RunParams = {}
): Promise<MigrationState> => {
  const { logger, signal } = deps;

  if (
    state.cursor === undefined &&
    state.lastScanCandidates === 0 &&
    state.lastFullScanAt !== undefined &&
    now.getTime() - state.lastFullScanAt < FULL_SCAN_SKIP_MS
  ) {
    logger.debug('No SLI pipeline to migrate during the last full scan, skipping');
    return state;
  }

  let cursor = state.cursor;

  try {
    if (!(await isRoutingPipelineInstalled(deps))) {
      logger.warn(
        `Skipping the SLI pipelines migration: routing pipeline [${SLI_ROUTING_PIPELINE_NAME}] is missing`
      );
      return state;
    }

    const candidates = await listCandidates(deps);
    const candidateIds = candidates.map(({ id }) => id);
    const limiter = pLimit(CONCURRENCY);
    const start = cursor ? sortedLastIndex(candidateIds, cursor) : 0;
    const end = Math.min(candidateIds.length, start + pageSize * maxPages);
    let migrated = 0;

    for (let index = start; index < end; index += pageSize) {
      signal.throwIfAborted();
      const batch = candidates.slice(index, index + pageSize);
      const results = await Promise.all(
        batch.map((candidate) => limiter(() => migratePipeline(candidate, deps)))
      );
      migrated += results.filter(Boolean).length;
      cursor = batch[batch.length - 1].id;
    }

    if (end < candidateIds.length) {
      logger.debug(`Migrated ${migrated} SLI pipelines, will resume on next run`);
      return { ...state, cursor };
    }

    if (migrated > 0) {
      logger.info(`Migrated ${migrated} SLI pipelines to the shared routing pipeline`);
    }

    return { lastFullScanAt: now.getTime(), lastScanCandidates: candidateIds.length - migrated };
  } catch (error) {
    if (signal.aborted && isAbortError(error)) {
      logger.debug('SLI pipelines migration aborted');
      return { ...state, cursor };
    }
    throw error;
  }
};

const isRoutingPipelineInstalled = async ({ esClient, signal }: Dependencies) => {
  const response = await esClient.ingest.getPipeline(
    { id: SLI_ROUTING_PIPELINE_NAME },
    { ignore: [404], signal }
  );
  return response?.[SLI_ROUTING_PIPELINE_NAME] !== undefined;
};

// Lists the SLI pipelines to migrate, sorted by id so the cursor can resume the scan.
const listCandidates = async ({ esClient, logger, signal }: Dependencies): Promise<Candidate[]> => {
  const response = await esClient.ingest.getPipeline(
    { id: SLI_PIPELINE_PATTERN },
    { ignore: [404], signal }
  );

  const candidates: Candidate[] = [];
  for (const [id, pipeline] of Object.entries(response ?? {})) {
    const selection = selectMigrationCandidate(pipeline);
    if (selection.type === 'candidate') {
      candidates.push({ id, version: selection.version });
    } else if (selection.type === 'mismatch') {
      logger.warn(
        `Skipping SLI pipeline [${id}] migration: ${selection.field} [${selection.value}] does not match its version [${selection.version}]`
      );
    }
  }
  return sortBy(candidates, 'id');
};

// Returns true when the pipeline was migrated, or no longer needs to be.
const migratePipeline = async (
  { id }: Candidate,
  { esClient, logger, signal }: Dependencies
): Promise<boolean> => {
  try {
    // Re-read right before writing to keep concurrent edits.
    const response = await esClient.ingest.getPipeline({ id }, { ignore: [404], signal });
    const pipeline = response?.[id];
    if (!pipeline) {
      return true;
    }

    const selection = selectMigrationCandidate(pipeline);
    if (selection.type !== 'candidate') {
      return true;
    }

    await esClient.ingest.putPipeline(patchSliPipeline(id, pipeline, selection), { signal });
    return true;
  } catch (error) {
    if (signal.aborted && isAbortError(error)) {
      throw error;
    }
    logger.warn(`Failed to migrate SLI pipeline [${id}]: ${error.message}`);
    return false;
  }
};
