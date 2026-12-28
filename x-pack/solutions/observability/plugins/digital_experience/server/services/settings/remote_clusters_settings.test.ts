/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-internal/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { DEFAULT_REMOTE_CLUSTERS_SETTINGS } from '../../../common/indices';
import { SETTINGS_SO_ID, SETTINGS_SO_TYPE } from '../../saved_objects';
import {
  getRemoteClusters,
  getRemoteClustersSettings,
  saveRemoteClustersSettings,
} from './remote_clusters_settings';

/** A remote cluster of `_remote/info`, connected or not. */
const sniffCluster = (connected: boolean): estypes.ClusterRemoteInfoClusterRemoteSniffInfo => ({
  connected,
  mode: 'sniff',
  seeds: ['127.0.0.1:9300'],
  num_nodes_connected: connected ? 1 : 0,
  max_connections_per_cluster: 3,
  initial_connect_timeout: '30s',
  skip_unavailable: true,
});

describe('getRemoteClustersSettings', () => {
  it('searches no remote cluster when nothing was saved', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

    expect(await getRemoteClustersSettings(client)).toEqual(DEFAULT_REMOTE_CLUSTERS_SETTINGS);
  });

  it('reads the saved settings by their id', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockResolvedValue({
      id: SETTINGS_SO_ID,
      type: SETTINGS_SO_TYPE,
      attributes: { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west'] },
      references: [],
    });

    expect(await getRemoteClustersSettings(client)).toEqual({
      useAllRemoteClusters: false,
      selectedRemoteClusters: ['eu-west'],
    });
    expect(client.get).toHaveBeenCalledWith(SETTINGS_SO_TYPE, SETTINGS_SO_ID);
  });

  it('fails on a read error that is not a missing object', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockRejectedValue(new Error('boom'));

    await expect(getRemoteClustersSettings(client)).rejects.toThrow('boom');
  });
});

describe('saveRemoteClustersSettings', () => {
  it('overwrites the one object of the space, each cluster once', async () => {
    const client = savedObjectsClientMock.create();
    client.create.mockImplementation(async (type, attributes) => ({
      id: SETTINGS_SO_ID,
      type,
      attributes,
      references: [],
    }));

    expect(
      await saveRemoteClustersSettings(client, {
        useAllRemoteClusters: false,
        selectedRemoteClusters: ['eu-west', 'eu-west', 'us-east'],
      })
    ).toEqual({ useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'us-east'] });
    expect(client.create).toHaveBeenCalledWith(
      SETTINGS_SO_TYPE,
      { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'us-east'] },
      { id: SETTINGS_SO_ID, overwrite: true }
    );
  });
});

describe('getRemoteClusters', () => {
  it('lists the remote clusters with whether each is connected', async () => {
    const { cluster } = elasticsearchServiceMock.createElasticsearchClient();
    cluster.remoteInfo.mockResolvedValue({
      'eu-west': sniffCluster(true),
      'us-east': sniffCluster(false),
    });

    expect(await getRemoteClusters({ cluster })).toEqual([
      { name: 'eu-west', isConnected: true },
      { name: 'us-east', isConnected: false },
    ]);
  });

  it('knows no clusters, and says so, when it can not ask', async () => {
    const { cluster } = elasticsearchServiceMock.createElasticsearchClient();
    cluster.remoteInfo.mockRejectedValue(new Error('boom'));
    const logger = loggingSystemMock.createLogger();

    expect(await getRemoteClusters({ cluster }, logger)).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
