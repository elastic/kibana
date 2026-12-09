/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import {
  CROSS_PROJECT_INDICES,
  LOCAL_INDICES,
  getRemoteClusterAliases,
  resolveIndices,
  type DigitalExperienceIndices,
} from '../../../common/indices';
import {
  getRemoteClusters,
  getRemoteClustersSettings,
} from '../../services/settings/remote_clusters_settings';
import { describeError } from './errors';

/** What `getIndices` reads of a request's core context. */
export interface IndicesCoreContext {
  /** Set under cross-project search, which adds the other projects by itself. */
  isCrossProjectSearch?: boolean;
  savedObjects: { client: Pick<SavedObjectsClientContract, 'get'> };
  elasticsearch: { client: { asInternalUser: Pick<ElasticsearchClient, 'cluster'> } };
}

/**
 * The index expressions the request's views read: this cluster's, and the remote clusters' the
 * space's settings select, those this cluster still has. Settings that can't be read leave the
 * views on this cluster, which is where they run without any.
 */
export const getIndices = async (
  core: Promise<IndicesCoreContext>,
  logger?: Logger
): Promise<DigitalExperienceIndices> => {
  const { savedObjects, elasticsearch, isCrossProjectSearch } = await core;
  // CPS searches the projects of the space without a `cluster:` prefix, so there is nothing to add.
  if (isCrossProjectSearch) {
    return CROSS_PROJECT_INDICES;
  }
  try {
    const settings = await getRemoteClustersSettings(savedObjects.client);
    if (!settings.useAllRemoteClusters && settings.selectedRemoteClusters.length === 0) {
      return LOCAL_INDICES;
    }
    // All clusters are searched with a wildcard, so only a selection needs to know which ones this
    // cluster still has: an alias it no longer has fails the whole search.
    const remoteClusters = settings.useAllRemoteClusters
      ? undefined
      : await getRemoteClusters(elasticsearch.client.asInternalUser, logger);
    const aliases = getRemoteClusterAliases(settings, remoteClusters);
    return aliases.length === 0 ? LOCAL_INDICES : resolveIndices(aliases);
  } catch (error) {
    logger?.warn(
      `Could not read the remote cluster settings, searching this cluster only: ${describeError(error)}`
    );
    return LOCAL_INDICES;
  }
};
