/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import type { RemoteClusterStatus } from '../../common/indices';
import { useApiClient } from './use_api_client';
import { useIndices } from './use_indices';

/** How often the status is read again while a page is open and in view. */
export const REMOTE_CLUSTERS_STATUS_REFRESH_MS = 60_000;

export interface RemoteClustersStatusState {
  clusters: RemoteClusterStatus[];
  /**
   * Whether the status is not known yet: the indices that say which clusters are searched are
   * loading, or the first read with remote clusters searched is in flight. A view that chooses by
   * the status waits for it instead of showing the choice it would make without it.
   */
  isLoading: boolean;
}

/**
 * The status of the remote clusters the views search: which are down and which have session
 * summaries. It is read when the page opens and again when the selection changes, every minute
 * while the page is in view, and when it comes back into view, so a cluster that goes down or
 * recovers after the page opened shows within a minute. Empty while only this cluster is
 * searched, and when the status can't be read.
 */
export const useRemoteClustersStatusState = (): RemoteClustersStatusState => {
  const apiClient = useApiClient();
  const {
    indices: { remoteClusters },
    isLoading: isIndicesLoading,
  } = useIndices();
  const clustersKey = remoteClusters.join(',');
  // Nothing to read while only this cluster is searched, nor until the indices say which are.
  const isWatching = !isIndicesLoading && clustersKey !== '';
  const { value, error, refresh } = useAbortableAsync(
    ({ signal }) =>
      isIndicesLoading || clustersKey === ''
        ? undefined
        : apiClient.fetch('GET /internal/digital_experience/settings/clusters', { signal }),
    [apiClient, isIndicesLoading, clustersKey]
  );

  useEffect(() => {
    if (!isWatching) {
      return;
    }
    const refreshInView = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    const interval = setInterval(refreshInView, REMOTE_CLUSTERS_STATUS_REFRESH_MS);
    document.addEventListener('visibilitychange', refreshInView);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshInView);
    };
  }, [isWatching, refresh]);

  return {
    clusters: value?.clusters ?? [],
    // Until the indices are known the clusters are not either, so a view that waits for them
    // does not show the choice it would make with only this cluster searched.
    isLoading: isIndicesLoading || (isWatching && value === undefined && error === undefined),
  };
};

/** The status of the remote clusters, see `useRemoteClustersStatusState`. */
export const useRemoteClustersStatus = (): RemoteClusterStatus[] =>
  useRemoteClustersStatusState().clusters;
