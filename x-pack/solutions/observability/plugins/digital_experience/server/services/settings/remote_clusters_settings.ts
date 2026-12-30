/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SavedObjectsErrorHelpers,
  type ElasticsearchClient,
  type Logger,
  type SavedObjectsClientContract,
} from '@kbn/core/server';
import {
  DEFAULT_REMOTE_CLUSTERS_SETTINGS,
  type RemoteCluster,
  type RemoteClustersSettings,
} from '../../../common/indices';
import { describeError } from '../../lib/helpers/errors';
import { SETTINGS_SO_ID, SETTINGS_SO_TYPE, settingsAttributesSchema } from '../../saved_objects';

/** The space's remote cluster settings: none are searched until someone selects them. */
export const getRemoteClustersSettings = async (
  client: Pick<SavedObjectsClientContract, 'get'>
): Promise<RemoteClustersSettings> => {
  try {
    const { attributes } = await client.get(SETTINGS_SO_TYPE, SETTINGS_SO_ID);
    const { useAllRemoteClusters, selectedRemoteClusters } =
      settingsAttributesSchema.validate(attributes);
    return { useAllRemoteClusters, selectedRemoteClusters };
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return DEFAULT_REMOTE_CLUSTERS_SETTINGS;
    }
    throw error;
  }
};

/** Saves the space's remote cluster settings over the saved ones. */
export const saveRemoteClustersSettings = async (
  client: Pick<SavedObjectsClientContract, 'create'>,
  { useAllRemoteClusters, selectedRemoteClusters }: RemoteClustersSettings
): Promise<RemoteClustersSettings> => {
  const { attributes } = await client.create<RemoteClustersSettings>(
    SETTINGS_SO_TYPE,
    { useAllRemoteClusters, selectedRemoteClusters: [...new Set(selectedRemoteClusters)] },
    { id: SETTINGS_SO_ID, overwrite: true }
  );
  return attributes;
};

/**
 * The remote clusters of this cluster and whether each is connected. Asked as the internal user,
 * as the connection says nothing a search user couldn't see, and `monitor` is not theirs to need.
 * Without an answer it is empty, as no cluster is known to be down.
 */
export const getRemoteClusters = async (
  esClient: Pick<ElasticsearchClient, 'cluster'>,
  logger?: Logger
): Promise<RemoteCluster[] | undefined> => {
  try {
    const info = await esClient.cluster.remoteInfo();
    return Object.entries(info).map(([name, { connected }]) => ({
      name,
      isConnected: connected === true,
    }));
  } catch (error) {
    logger?.warn(`Could not read the remote clusters: ${describeError(error)}`);
    return undefined;
  }
};
