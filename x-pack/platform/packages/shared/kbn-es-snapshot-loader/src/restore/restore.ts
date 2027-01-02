/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { extractDataStreamName } from '../utils';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileGlobPatterns(patterns: string[]): RegExp[] {
  return patterns.map((pattern) => {
    const escaped = escapeRegExp(pattern).replace(/\\\*/g, '.*');
    return new RegExp(`^${escaped}$`);
  });
}

export function filterIndicesToRestore(snapshotIndices: string[], patterns: string[]): string[] {
  const compiledPatterns = compileGlobPatterns(patterns);

  return snapshotIndices.filter((index) => {
    const dataStreamName = extractDataStreamName(index);
    const namesToCheck = dataStreamName ? [index, dataStreamName] : [index];

    return compiledPatterns.some((regex) => namesToCheck.some((name) => regex.test(name)));
  });
}

const BACKING_INDEX_SUFFIX = String.raw`-\d{4}\.\d{2}\.\d{2}-\d+$`;

export interface RestoreTargets {
  /** Index and data stream names to pass to the snapshot restore API. */
  targets: string[];
  /** Data streams restored by name, so Elasticsearch recreates the stream. */
  dataStreams: string[];
  /** Data streams whose backing indices are restored as standalone indices. */
  partialDataStreams: string[];
}

function backingIndices(indices: string[], dataStream: string, prefix: 'ds' | 'fs'): string[] {
  const pattern = new RegExp(`^\\.${prefix}-${escapeRegExp(dataStream)}${BACKING_INDEX_SUFFIX}`);
  return indices.filter((index) => pattern.test(index));
}

/** Uses data stream names so Elasticsearch recreates streams instead of standalone backing indices. */
export function resolveRestoreTargets({
  snapshotIndices,
  dataStreams,
  featureStateIndices,
  selectedIndices,
}: {
  snapshotIndices: string[];
  dataStreams: string[];
  featureStateIndices: readonly string[];
  selectedIndices: string[];
}): RestoreTargets {
  const selected = new Set(selectedIndices);
  const featureIndices = new Set(featureStateIndices);
  const restoredDataStreams: string[] = [];
  const partialDataStreams: string[] = [];
  const dataStreamByBackingIndex = new Map<string, string>();

  for (const dataStream of dataStreams) {
    const primary = backingIndices(snapshotIndices, dataStream, 'ds');
    if (primary.length === 0) {
      continue;
    }
    const failure = backingIndices(snapshotIndices, dataStream, 'fs');
    const selectedPrimary = primary.filter((index) => selected.has(index));
    if (selectedPrimary.length === 0) {
      continue;
    }

    const isSystem = [...primary, ...failure].some((index) => featureIndices.has(index));
    if (!isSystem && selectedPrimary.length === primary.length) {
      restoredDataStreams.push(dataStream);
      for (const index of [...primary, ...failure]) {
        dataStreamByBackingIndex.set(index, dataStream);
      }
      continue;
    }

    if (!isSystem) {
      partialDataStreams.push(dataStream);
    }
  }

  const targets: string[] = [];
  const emitted = new Set<string>();
  for (const index of selectedIndices) {
    const dataStream = dataStreamByBackingIndex.get(index);
    if (dataStream) {
      if (!emitted.has(dataStream)) {
        targets.push(dataStream);
        emitted.add(dataStream);
      }
      continue;
    }
    targets.push(index);
  }

  return { targets, dataStreams: restoredDataStreams, partialDataStreams };
}

export async function restoreIndices({
  esClient,
  log,
  repoName,
  snapshotName,
  indices,
  renamePattern,
  renameReplacement,
  indexSettings,
}: {
  esClient: Client;
  log: ToolingLog;
  repoName: string;
  snapshotName: string;
  indices: string[];
  renamePattern?: string;
  renameReplacement?: string;
  indexSettings?: Record<string, unknown>;
}): Promise<string[]> {
  if (indices.length === 0) {
    throw new Error('No indices specified for restore');
  }

  const hasRename = renamePattern && renameReplacement;
  log.debug(`Restoring ${indices.length} indices${hasRename ? ' to temp location' : ''}`);

  const restoreResponse = await esClient.snapshot.restore(
    {
      repository: repoName,
      snapshot: snapshotName,
      wait_for_completion: true,
      indices: indices.join(','),
      include_global_state: false,
      ...(hasRename && { rename_pattern: renamePattern, rename_replacement: renameReplacement }),
      ...(indexSettings !== undefined && { index_settings: indexSettings }),
    },
    { requestTimeout: 5 * 60 * 1000 }
  );

  let restoredNames = restoreResponse.snapshot?.indices;
  if (indexSettings === undefined) {
    restoredNames = hasRename
      ? indices.map((index) => index.replace(new RegExp(renamePattern), renameReplacement))
      : indices;
  }

  if (!restoredNames || restoredNames.length === 0) {
    throw new Error('Snapshot restore response did not include restored index names');
  }

  log.info(`Restore initiated for ${restoredNames.length} indices`);
  return restoredNames;
}

export async function waitForRestoredIndicesToBeActive({
  esClient,
  restoredIndices,
}: {
  esClient: Client;
  restoredIndices: string[];
}): Promise<void> {
  const health = await esClient.cluster.health(
    {
      index: restoredIndices.join(','),
      wait_for_active_shards: 'all',
      timeout: '120s',
    },
    { ignore: [408], requestTimeout: 130_000 }
  );

  if (health.timed_out) {
    throw new Error(
      `Restored indices did not become active within 120 seconds: ${restoredIndices.join(', ')}`
    );
  }
}
