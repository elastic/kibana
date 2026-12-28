/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-internal/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { CROSS_PROJECT_INDICES, LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import { SETTINGS_SO_ID, SETTINGS_SO_TYPE } from '../../saved_objects';
import { getIndices } from './get_indices';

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

const setup = ({
  settings,
  remoteInfo,
}: {
  settings?: { useAllRemoteClusters: boolean; selectedRemoteClusters: string[] };
  remoteInfo?: Record<string, boolean>;
}) => {
  const savedObjects = savedObjectsClientMock.create();
  if (settings) {
    savedObjects.get.mockResolvedValue({
      id: SETTINGS_SO_ID,
      type: SETTINGS_SO_TYPE,
      attributes: settings,
      references: [],
    });
  } else {
    savedObjects.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
  }
  const elasticsearch = elasticsearchServiceMock.createScopedClusterClient();
  elasticsearch.asInternalUser.cluster.remoteInfo.mockResolvedValue(
    Object.fromEntries(
      Object.entries(remoteInfo ?? {}).map(([name, connected]) => [name, sniffCluster(connected)])
    )
  );
  return {
    core: Promise.resolve({
      savedObjects: { client: savedObjects },
      elasticsearch: { client: elasticsearch },
    }),
    elasticsearch,
    logger: loggingSystemMock.createLogger(),
  };
};

describe('getIndices', () => {
  it('reads this cluster alone until remote clusters are selected', async () => {
    const { core, elasticsearch } = setup({});

    expect(await getIndices(core)).toBe(LOCAL_INDICES);
    expect(elasticsearch.asInternalUser.cluster.remoteInfo).not.toHaveBeenCalled();
  });

  it('searches every remote cluster with a wildcard, without asking which are connected', async () => {
    const { core, elasticsearch } = setup({
      settings: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
    });

    expect(await getIndices(core)).toEqual(resolveIndices(['*']));
    expect(elasticsearch.asInternalUser.cluster.remoteInfo).not.toHaveBeenCalled();
  });

  it('searches the selected clusters this cluster has, one that reads as not connected too', async () => {
    const { core } = setup({
      settings: {
        useAllRemoteClusters: false,
        selectedRemoteClusters: ['eu-west', 'us-east', 'gone'],
      },
      remoteInfo: { 'eu-west': true, 'us-east': false },
    });

    expect(await getIndices(core)).toEqual(resolveIndices(['eu-west', 'us-east']));
  });

  it('falls back to this cluster when every selected cluster was removed', async () => {
    const { core } = setup({
      settings: { useAllRemoteClusters: false, selectedRemoteClusters: ['gone'] },
      remoteInfo: { 'us-east': false },
    });

    expect(await getIndices(core)).toBe(LOCAL_INDICES);
  });

  it('reads this project alone under cross-project search, which adds the others by routing', async () => {
    const { core, elasticsearch } = setup({
      settings: { useAllRemoteClusters: true, selectedRemoteClusters: ['eu-west'] },
      remoteInfo: { 'eu-west': true },
    });
    const crossProject = core.then((context) => ({ ...context, isCrossProjectSearch: true }));

    expect(await getIndices(crossProject)).toBe(CROSS_PROJECT_INDICES);
    expect(elasticsearch.asInternalUser.cluster.remoteInfo).not.toHaveBeenCalled();
  });

  it('falls back to this cluster, and says so, when the settings can not be read', async () => {
    const { core, logger } = setup({});
    const savedObjects = (await core).savedObjects.client;
    savedObjects.get.mockRejectedValue(new Error('forbidden'));

    expect(await getIndices(core, logger)).toBe(LOCAL_INDICES);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('forbidden'));
  });
});
