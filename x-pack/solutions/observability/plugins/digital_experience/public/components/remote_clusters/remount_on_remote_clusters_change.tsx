/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useIndices } from '../../hooks/use_indices';

/**
 * Mounts its children again when the remote clusters the views search change after they were
 * first read, e.g. once someone saves the settings, so every page reads its data again from the
 * clusters now selected. The first read of the settings does not count: the routes read them
 * themselves, and the queries built in the browser wait for the indices.
 */
export function RemountOnRemoteClustersChange({ children }: { children: ReactNode }) {
  const {
    indices: { remoteClusters },
    isLoading,
  } = useIndices();
  const clustersKey = remoteClusters.join(',');
  const [generation, setGeneration] = useState(0);
  const lastReadKey = useRef<string>();

  useEffect(() => {
    if (isLoading) {
      return;
    }
    if (lastReadKey.current !== undefined && lastReadKey.current !== clustersKey) {
      setGeneration((current) => current + 1);
    }
    lastReadKey.current = clustersKey;
  }, [isLoading, clustersKey]);

  return <Fragment key={generation}>{children}</Fragment>;
}
