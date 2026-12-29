/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { ESQLSourceResult } from '@kbn/esql-types';
import type { ESQLEditorDeps } from '../types';
import {
  fetchAllSharedSources,
  fetchSharedSources,
  releaseSharedSources,
} from './shared_sources_cache';

export interface SharedSources {
  /** The sources loaded so far: the local ones first, then the remote ones too. */
  getSources: () => Promise<ESQLSourceResult[]>;
  /** Every source, waiting for the remote clusters. */
  getAllSources: () => Promise<ESQLSourceResult[]>;
  /** Whether the last `getSources` call returned before the remote sources were loaded. */
  hasPendingSources: () => boolean;
}

interface UseSharedSourcesParams {
  core: CoreStart;
  esqlService?: ESQLEditorDeps['esql'];
  projectRouting?: string;
}

/** Gives an editor the sources that all editors share, and releases its requests when it unmounts. */
export const useSharedSources = ({
  core,
  esqlService,
  projectRouting,
}: UseSharedSourcesParams): SharedSources => {
  const consumerRef = useRef({});
  const hasPendingSourcesRef = useRef(false);

  useEffect(() => {
    const consumer = consumerRef.current;
    return () => releaseSharedSources(consumer);
  }, []);

  const params = useMemo(
    () => ({
      core,
      getLicense: esqlService?.getLicense,
      enrichSources: esqlService?.enrichSources,
      projectRouting,
      consumer: consumerRef.current,
    }),
    [core, esqlService, projectRouting]
  );

  const getSources = useCallback(async () => {
    const { sources, hasPendingSources } = await fetchSharedSources(params);
    hasPendingSourcesRef.current = hasPendingSources;
    return sources;
  }, [params]);

  const getAllSources = useCallback(() => fetchAllSharedSources(params), [params]);

  const hasPendingSources = useCallback(() => hasPendingSourcesRef.current, []);

  return useMemo(
    () => ({ getSources, getAllSources, hasPendingSources }),
    [getSources, getAllSources, hasPendingSources]
  );
};
