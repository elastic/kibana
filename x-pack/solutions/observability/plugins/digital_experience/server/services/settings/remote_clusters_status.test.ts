/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { clustersOfSettings, getRemoteClustersStatus } from './remote_clusters_status';

/** A search response whose `_clusters` details are the given clusters', each with its status and shards. */
const searchResponse = (
  clusters: Record<string, { status: estypes.ClusterSearchStatus; shards: number }>
): estypes.SearchResponse => ({
  took: 1,
  timed_out: false,
  _shards: { total: 0, successful: 0, skipped: 0, failed: 0 },
  hits: { hits: [] },
  _clusters: {
    total: Object.keys(clusters).length,
    successful: 0,
    skipped: 0,
    running: 0,
    partial: 0,
    failed: 0,
    details: Object.fromEntries(
      Object.entries(clusters).map(([name, { status, shards }]) => [
        name,
        {
          status,
          indices: 'digital-experience-sessions-*',
          timed_out: false,
          _shards: { total: shards, successful: shards, skipped: 0, failed: 0 },
        },
      ])
    ),
  },
});

const remoteClusters = [
  { name: 'eu-west', isConnected: true },
  { name: 'us-east', isConnected: false },
];

describe('clustersOfSettings', () => {
  it('is every remote cluster when all are used', () => {
    expect(
      clustersOfSettings({ useAllRemoteClusters: true, selectedRemoteClusters: [] }, remoteClusters)
    ).toEqual([
      { name: 'eu-west', known: true },
      { name: 'us-east', known: true },
    ]);
  });

  it('is the selected clusters, a removed one as not known', () => {
    expect(
      clustersOfSettings(
        { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'gone'] },
        remoteClusters
      )
    ).toEqual([
      { name: 'eu-west', known: true },
      { name: 'gone', known: false },
    ]);
  });
});

describe('getRemoteClustersStatus', () => {
  const logger = loggingSystemMock.createLogger();
  const cluster = (name: string, known = true) => ({ name, known });

  it('probes the session summaries of every cluster this cluster has, an idle one too', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse({
        'eu-west': { status: 'successful', shards: 3 },
        'us-east': { status: 'successful', shards: 1 },
      })
    );

    const statuses = await getRemoteClustersStatus({
      esClient,
      clusters: [cluster('eu-west'), cluster('us-east'), cluster('gone', false)],
      logger,
    });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: ['eu-west:digital-experience-sessions-*', 'us-east:digital-experience-sessions-*'],
        size: 0,
      }),
      expect.anything()
    );
    expect(statuses).toEqual([
      { name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: true },
      { name: 'us-east', isConnected: true, problem: null, hasSessionSummaries: true },
      { name: 'gone', isConnected: false, problem: 'removed', hasSessionSummaries: false },
    ]);
  });

  it('says a cluster has no summaries when no index matched there', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse({ 'eu-west': { status: 'successful', shards: 0 } })
    );

    expect(
      await getRemoteClustersStatus({ esClient, clusters: [cluster('eu-west')], logger })
    ).toEqual([{ name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: false }]);
  });

  it('reports a cluster the search skips twice as not connected, with its summaries unknown', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse({ 'eu-west': { status: 'skipped', shards: 0 } })
    );

    expect(
      await getRemoteClustersStatus({ esClient, clusters: [cluster('eu-west')], logger })
    ).toEqual([
      { name: 'eu-west', isConnected: false, problem: 'unreachable', hasSessionSummaries: null },
    ]);
    expect(esClient.search).toHaveBeenCalledTimes(2);
  });

  it('says a cluster the search reached but could not read failed, not that it is not connected', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse({
        'eu-west': { status: 'successful', shards: 2 },
        'us-east': { status: 'failed', shards: 0 },
      })
    );

    expect(
      await getRemoteClustersStatus({
        esClient,
        clusters: [cluster('eu-west'), cluster('us-east')],
        logger,
      })
    ).toEqual([
      { name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: true },
      { name: 'us-east', isConnected: false, problem: 'failed', hasSessionSummaries: null },
    ]);
  });

  it('searches a skipped cluster once more, as it connects when first searched', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search
      .mockResolvedValueOnce(
        searchResponse({
          'eu-west': { status: 'successful', shards: 2 },
          'us-east': { status: 'skipped', shards: 0 },
        })
      )
      .mockResolvedValueOnce(searchResponse({ 'us-east': { status: 'successful', shards: 1 } }));

    expect(
      await getRemoteClustersStatus({
        esClient,
        clusters: [cluster('eu-west'), cluster('us-east')],
        logger,
      })
    ).toEqual([
      { name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: true },
      { name: 'us-east', isConnected: true, problem: null, hasSessionSummaries: true },
    ]);
    expect(esClient.search).toHaveBeenLastCalledWith(
      expect.objectContaining({ index: ['us-east:digital-experience-sessions-*'] }),
      expect.anything()
    );
  });

  it('does not search without a cluster this cluster has', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();

    expect(
      await getRemoteClustersStatus({ esClient, clusters: [cluster('gone', false)], logger })
    ).toEqual([
      { name: 'gone', isConnected: false, problem: 'removed', hasSessionSummaries: false },
    ]);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('keeps a cluster up when the probe fails, with its summaries unknown rather than none', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockRejectedValue(new Error('boom'));

    expect(
      await getRemoteClustersStatus({ esClient, clusters: [cluster('eu-west')], logger })
    ).toEqual([{ name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: null }]);
    expect(logger.warn).toHaveBeenCalled();
  });
});
