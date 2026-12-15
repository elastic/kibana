/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef } from 'react';
import type { RemoteClusterStatus } from '../../common/indices';

/**
 * The remote clusters known to build session summaries. A cluster found connected with summaries
 * stays one for as long as the status still lists it, so a poll that finds it down, or unsure,
 * does not make a page that chose by it choose again and drop its state: a cluster that is down
 * has its sessions skipped, and the page says it is down.
 */
export const useClustersWithSummaries = (clusters: readonly RemoteClusterStatus[]): string[] => {
  const known = useRef(new Set<string>());
  clusters.forEach(({ name, isConnected, hasSessionSummaries }) => {
    if (isConnected && hasSessionSummaries === true) {
      known.current.add(name);
    }
  });
  return clusters.map(({ name }) => name).filter((name) => known.current.has(name));
};
