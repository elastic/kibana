/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { escapeRegExp } from 'lodash';
import type { HttpRequestGroup, SampleRequest } from '../../../../common/types/network';
import { getBackendTracesOfRequests } from '../../../lib/otel/backend_spans';

/** A group of requests that carries the sample requests to follow into their traces. */
interface WithSampleRequests {
  slowestRequest: SampleRequest | null;
  slowestFailedRequest: SampleRequest | null;
}

/**
 * The requests with the backend spans of the trace of each sample request counted, so the Network
 * tab can say whether a trace leads anywhere. The count is on top of the requests: if it can't be
 * made (no read access to the APM indices, or a failed search), the requests come back as they are,
 * with their spans not counted, and the tab is not lost. A sample read from a remote cluster is
 * looked for in that cluster's backend indices, and its Discover destination is there.
 */
export const withBackendSpans = async <TGroup extends WithSampleRequests = HttpRequestGroup>(
  requests: TGroup[],
  {
    esClient,
    getBackendIndices,
    logger,
    excludeServiceName,
    description = 'the browser traces',
  }: {
    esClient: TracedElasticsearchClient;
    /** The indices backend spans are in; read only when there is a trace to look for. */
    getBackendIndices: () => Promise<string>;
    logger: Logger;
    /** A mobile app's service name, to leave its own spans out of the count; browsers leave out their SDK's. */
    excludeServiceName?: string;
    /** What the traces are, for the log when they can't be counted. */
    description?: string;
  }
): Promise<TGroup[]> => {
  const samples = requests.flatMap(({ slowestRequest, slowestFailedRequest }) => {
    return [slowestRequest, slowestFailedRequest].flatMap((request) => (request ? [request] : []));
  });
  // Each cluster's traces are looked for in its own indices: a remote cluster's request was traced
  // there, and this cluster's indices would say it has no backend spans.
  const clusters = [...new Set(samples.map(({ cluster }) => cluster ?? ''))];
  const tracesByCluster = new Map(
    await Promise.all(
      clusters.map(
        async (cluster) =>
          [
            cluster,
            await getBackendTracesOfRequests({
              esClient,
              getBackendIndices: cluster
                ? async () => onCluster(await getBackendIndices(), cluster)
                : getBackendIndices,
              logger,
              requests: samples.filter((request) => (request.cluster ?? '') === cluster),
              description,
              excludeServiceName,
              cluster: cluster || undefined,
            }),
          ] as const
      )
    )
  );
  if ([...tracesByCluster.values()].every((traces) => !traces)) {
    return requests;
  }

  const counted = (request: SampleRequest | null): SampleRequest | null => {
    const backend = request
      ? tracesByCluster.get(request.cluster ?? '')?.get(request.traceId)
      : undefined;
    return request && backend
      ? {
          ...request,
          backendSpanCount: backend.spanCount,
          openableInApm: backend.openableInApm,
          traceIndices: backend.traceIndices,
        }
      : request;
  };
  return requests.map((group) => {
    return {
      ...group,
      slowestRequest: counted(group.slowestRequest),
      slowestFailedRequest: counted(group.slowestFailedRequest),
    };
  });
};

/** Whether a cluster alias pattern, e.g. `eu-*` or `*`, names `cluster`, as Elasticsearch matches it. */
const namesCluster = (alias: string, cluster: string): boolean =>
  new RegExp(`^${alias.split('*').map(escapeRegExp).join('.*')}$`).test(cluster);

/** A pattern's cluster alias, if it has one, and its index pattern. */
const splitAlias = (index: string): { alias?: string; pattern: string } => {
  const separatorAt = index.indexOf(':');
  return separatorAt < 0
    ? { pattern: index }
    : { alias: index.slice(0, separatorAt), pattern: index.slice(separatorAt + 1) };
};

/**
 * The index patterns on a remote cluster: each local pattern prefixed with its alias, one on a
 * cluster pattern that names it (`*:`, `eu-*:`) put on it, and one on another cluster left out, as
 * the trace was recorded on this one. An index exclusion stays one after the alias
 * (`-pattern` and `-eu-*:pattern` become `cluster:-pattern`). Empty when there is nothing to read
 * there: a cluster exclusion (`-cluster:*`, `-eu-*:*`) names it, or only exclusions are left.
 * A `cluster` that is itself a pattern (`*`, every remote cluster) spans the clusters of the
 * others, so what they name stays as it is (`eu-west:custom-traces-*`) next to the local patterns
 * put on all of them (`*:traces-apm*`).
 */
export const onCluster = (indices: string, cluster: string): string => {
  const isClusterPattern = cluster.includes('*');
  const patterns = indices
    .split(',')
    .map((index) => splitAlias(index.trim()))
    .filter(({ pattern }) => pattern);
  const isExcluded = patterns.some(
    ({ alias, pattern }) =>
      alias?.startsWith('-') && pattern === '*' && namesCluster(alias.slice(1), cluster)
  );
  if (isExcluded) {
    return '';
  }
  const onIt = patterns.flatMap(({ alias, pattern }): Array<{ text: string; isRead: boolean }> => {
    if (alias === undefined) {
      return [{ text: `${cluster}:${pattern}`, isRead: !pattern.startsWith('-') }];
    }
    const isExclusion = alias.startsWith('-');
    const named = isExclusion ? alias.slice(1) : alias;
    if (namesCluster(named, cluster)) {
      return [{ text: `${cluster}:${isExclusion ? '-' : ''}${pattern}`, isRead: !isExclusion }];
    }
    if (!isClusterPattern) {
      return [];
    }
    const isClusterExclusion = isExclusion && pattern === '*';
    return [
      {
        text: isClusterExclusion ? alias + ':*' : `${named}:${isExclusion ? '-' : ''}${pattern}`,
        isRead: !isExclusion,
      },
    ];
  });
  return onIt.some(({ isRead }) => isRead) ? onIt.map(({ text }) => text).join(',') : '';
};
