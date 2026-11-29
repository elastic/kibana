/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import { defer, map, retry, shareReplay, takeUntil } from 'rxjs';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

/** @internal */
export interface ClusterInfo {
  cluster_name: string;
  cluster_uuid: string;
  cluster_version: string;
  cluster_build_flavor?: string;
}

/** @internal */
export interface GetClusterInfoOptions {
  readonly stop$?: Observable<void>;
  readonly signal?: AbortSignal;
}

/**
 * Returns the cluster info from the Elasticsearch cluster.
 * @param internalClient Elasticsearch client
 * @param options Optional lifecycle controls to stop retries and abort in-flight requests
 * @internal
 */
export function getClusterInfo$(
  internalClient: ElasticsearchClient,
  options?: GetClusterInfoOptions
): Observable<ClusterInfo> {
  const base$ = defer(() =>
    options?.signal
      ? internalClient.info(undefined, { signal: options.signal })
      : internalClient.info()
  ).pipe(
    map((info) => ({
      cluster_name: info.cluster_name,
      cluster_uuid: info.cluster_uuid,
      cluster_version: info.version.number,
      cluster_build_flavor: info.version.build_flavor,
    })),
    retry({ delay: 1000 })
  );

  return (options?.stop$ ? base$.pipe(takeUntil(options.stop$)) : base$).pipe(shareReplay(1));
}
