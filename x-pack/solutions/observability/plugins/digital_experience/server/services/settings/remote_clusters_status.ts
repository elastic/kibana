/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type {
  RemoteCluster,
  RemoteClusterProblem,
  RemoteClusterStatus,
  RemoteClustersSettings,
} from '../../../common/indices';
import { ALL_SESSIONS_INDEX_PATTERN } from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';

/** How long a skipped cluster is given to connect before it is searched once more. */
const RECONNECT_WAIT_MS = 1000;

const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });

/** A cluster the settings name, and whether this cluster has it. */
export interface SettingsCluster {
  name: string;
  known: boolean;
}

/** The clusters the settings name: all the remote ones, or the selected ones, removed ones too. */
export const clustersOfSettings = (
  { useAllRemoteClusters, selectedRemoteClusters }: RemoteClustersSettings,
  remoteClusters: readonly RemoteCluster[]
): SettingsCluster[] => {
  const names = new Set(remoteClusters.map(({ name }) => name));
  return (useAllRemoteClusters ? [...names] : selectedRemoteClusters).map((name) => ({
    name,
    known: names.has(name),
  }));
};

/** Why a cluster is not connected: removed, skipped by the search, or failed by it. */
const toProblem = (isKnown: boolean, failed: boolean): RemoteClusterProblem => {
  if (!isKnown) {
    return 'removed';
  }
  return failed ? 'failed' : 'unreachable';
};

/**
 * The status of the remote clusters the settings select. The clusters this cluster has are probed
 * with one search over their session summaries, as the user, which also connects an idle one, and
 * says whether the summaries are there and whether the user can search the cluster at all. A
 * cluster the search skips or fails on, or that was removed, is reported as not connected, with
 * the `problem` that tells which.
 */
export const getRemoteClustersStatus = async ({
  esClient,
  clusters,
  logger,
  signal,
}: {
  /** Client of the current user. */
  esClient: ElasticsearchClient;
  clusters: readonly SettingsCluster[];
  logger: Logger;
  signal?: AbortSignal;
}): Promise<RemoteClusterStatus[]> => {
  const known = clusters.filter((cluster) => cluster.known);
  if (known.length === 0) {
    return clusters.map(({ name }) => ({
      name,
      isConnected: false,
      problem: 'removed',
      hasSessionSummaries: false,
    }));
  }

  const probed = new Map<
    string,
    { searched: boolean; failed: boolean; hasSessionSummaries: boolean }
  >();
  let probeFailed = false;
  const probe = async (names: string[]) => {
    const response = await esClient.search(
      {
        index: names.map((name) => `${name}:${ALL_SESSIONS_INDEX_PATTERN}`),
        size: 0,
        track_total_hits: false,
        ignore_unavailable: true,
        allow_no_indices: true,
      },
      { signal }
    );
    Object.entries(response._clusters?.details ?? {}).forEach(([name, detail]) => {
      const searched = detail.status === 'successful' || detail.status === 'partial';
      probed.set(name, {
        searched,
        failed: detail.status === 'failed',
        hasSessionSummaries: searched && (detail._shards?.total ?? 0) > 0,
      });
    });
  };
  try {
    await probe(known.map(({ name }) => name));
    // Elasticsearch connects to an idle remote cluster when a search first needs it, and that
    // search skips the cluster while it connects, so a skipped one is searched once more.
    const skipped = known.filter(({ name }) => probed.get(name)?.searched !== true);
    if (skipped.length > 0) {
      await delay(RECONNECT_WAIT_MS, signal);
      await probe(skipped.map(({ name }) => name));
    }
  } catch (error) {
    probeFailed = true;
    logger.warn(`Could not probe the remote clusters' session summaries: ${describeError(error)}`);
  }

  return clusters.map(({ name, known: isKnown }) => {
    const result = probed.get(name);
    // A failed probe says nothing about the connection, so a cluster this cluster has stays up.
    const isConnected = isKnown && (probeFailed || result?.searched === true);
    return {
      name,
      isConnected,
      problem: isConnected ? null : toProblem(isKnown, result?.failed === true),
      // A cluster that was removed has none; one that was not searched, or whose probe failed, is
      // not known to have none, which the UI must not tell users to fix by turning sessions on.
      hasSessionSummaries: !isKnown ? false : result?.searched ? result.hasSessionSummaries : null,
    };
  });
};
