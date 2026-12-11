/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { RemoteClusterStatus } from '../../common/indices';
import { useClustersWithSummaries } from './use_clusters_with_summaries';

const status = (
  name: string,
  isConnected: boolean,
  hasSessionSummaries: boolean | null
): RemoteClusterStatus => ({
  name,
  isConnected,
  problem: isConnected ? null : 'unreachable',
  hasSessionSummaries,
});

describe('useClustersWithSummaries', () => {
  it('lists the connected clusters that have summaries', () => {
    const { result } = renderHook(() =>
      useClustersWithSummaries([
        status('eu-west', true, true),
        status('us-east', true, false),
        status('ap-south', true, null),
        status('sa-east', false, true),
      ])
    );

    expect(result.current).toEqual(['eu-west']);
  });

  it('keeps a cluster once known while the status still lists it, down or unsure', () => {
    const { result, rerender } = renderHook(({ clusters }) => useClustersWithSummaries(clusters), {
      initialProps: { clusters: [status('eu-west', true, true)] },
    });
    expect(result.current).toEqual(['eu-west']);

    rerender({ clusters: [status('eu-west', false, null)] });

    expect(result.current).toEqual(['eu-west']);
  });

  it('drops a cluster the selection no longer lists', () => {
    const { result, rerender } = renderHook(({ clusters }) => useClustersWithSummaries(clusters), {
      initialProps: { clusters: [status('eu-west', true, true), status('us-east', true, true)] },
    });

    rerender({ clusters: [status('us-east', true, true)] });

    expect(result.current).toEqual(['us-east']);
  });

  it('knows no cluster before the status answers', () => {
    const { result } = renderHook(() => useClustersWithSummaries([]));

    expect(result.current).toEqual([]);
  });
});
