/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import { ToolingLog } from '@kbn/tooling-log';
import {
  DEFAULT_REINDEX_REQUEST_TIMEOUT_MS,
  getDestinationInfo,
  reindexAllIndices,
} from './reindex';
import { createTimestampPipeline } from './pipeline';
import { getMaxTimestampFromData, replaySnapshot } from '.';

const log = new ToolingLog({
  level: 'silent',
  writeTo: {
    write: () => {},
  },
});

const createMockEsClient = (esqlResponse?: { values: unknown[][] }): Client =>
  ({
    ingest: {
      putPipeline: jest.fn().mockResolvedValue({}),
      deletePipeline: jest.fn().mockResolvedValue({}),
    },
    reindex: jest.fn(),
    esql: {
      query: jest.fn().mockResolvedValue(esqlResponse ?? { columns: [], values: [] }),
    },
  }) as unknown as Client;

describe('getDestinationInfo', () => {
  it('extracts data stream name from backing index', () => {
    expect(getDestinationInfo('.ds-logs-nginx-default-2024.01.01-000001')).toEqual({
      destIndex: 'logs-nginx-default',
      isDataStream: true,
    });
  });

  it('returns original name for non-backing index', () => {
    expect(getDestinationInfo('logs-nginx-default')).toEqual({
      destIndex: 'logs-nginx-default',
      isDataStream: false,
    });
  });

  it('handles complex data stream names with dots', () => {
    expect(getDestinationInfo('.ds-metrics-system.cpu-default-2024.12.08-000001')).toEqual({
      destIndex: 'metrics-system.cpu-default',
      isDataStream: true,
    });
  });
});

describe('createTimestampPipeline', () => {
  it('creates pipeline with correct timestamp parameter', async () => {
    const esClient = createMockEsClient();
    const maxTimestamp = '2024-01-15T12:00:00.000Z';
    const pipelineName = 'test-pipeline';

    const nowMs = Date.parse('2024-01-15T13:00:00.000Z');

    await createTimestampPipeline({
      esClient,
      log,
      pipelineName,
      anchorTimestamp: maxTimestamp,
      nowMs,
    });

    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        id: pipelineName,
        processors: expect.arrayContaining([
          expect.objectContaining({
            script: expect.objectContaining({
              params: { anchor_timestamp: maxTimestamp, now_ms: nowMs },
            }),
          }),
        ]),
      })
    );
  });
});

describe('reindexAllIndices', () => {
  it('uses reindex API with correct parameters', async () => {
    const esClient = createMockEsClient();
    (esClient.reindex as unknown as jest.Mock).mockResolvedValue({
      timed_out: false,
      total: 10,
      created: 10,
      failures: [],
    });

    const result = await reindexAllIndices({
      esClient,
      log,
      restoredIndices: ['snapshot-loader-temp-a'],
      originalIndices: ['logs-nginx-default'],
      pipelineName: 'my-pipeline',
      maxTimestamp: '2024-01-15T12:00:00.000Z',
      concurrency: 1,
    });

    expect(esClient.reindex).toHaveBeenCalledWith(
      expect.objectContaining({
        wait_for_completion: true,
        source: { index: 'snapshot-loader-temp-a' },
        dest: expect.objectContaining({
          index: 'logs-nginx-default',
          pipeline: 'my-pipeline',
          op_type: 'index',
        }),
      }),
      expect.objectContaining({ requestTimeout: DEFAULT_REINDEX_REQUEST_TIMEOUT_MS })
    );
    expect(result).toEqual(['logs-nginx-default']);
  });

  it('treats any failures as an error and does not count as successful', async () => {
    const esClient = createMockEsClient();
    (esClient.reindex as unknown as jest.Mock).mockResolvedValue({
      timed_out: false,
      total: 10,
      created: 9,
      failures: [{ cause: { type: 'mapper_parsing_exception', reason: 'bad field' } }],
    });

    const result = await reindexAllIndices({
      esClient,
      log,
      restoredIndices: ['snapshot-loader-temp-a'],
      originalIndices: ['logs-nginx-default'],
      pipelineName: 'my-pipeline',
      maxTimestamp: '2024-01-15T12:00:00.000Z',
      concurrency: 1,
    });

    expect(result).toEqual([]);
  });

  it('treats timed_out=true as an error and does not count as successful', async () => {
    const esClient = createMockEsClient();
    (esClient.reindex as unknown as jest.Mock).mockResolvedValue({
      timed_out: true,
      total: 10,
      created: 10,
      failures: [],
    });

    const result = await reindexAllIndices({
      esClient,
      log,
      restoredIndices: ['snapshot-loader-temp-a'],
      originalIndices: ['logs-nginx-default'],
      pipelineName: 'my-pipeline',
      maxTimestamp: '2024-01-15T12:00:00.000Z',
      concurrency: 1,
    });

    expect(result).toEqual([]);
  });
});

describe('getMaxTimestampFromData', () => {
  it('returns max timestamp from ES|QL query result', async () => {
    const maxTimestamp = '2024-01-15T12:00:00.000Z';
    const esClient = createMockEsClient({
      values: [['2024-01-15T10:00:00.000Z', maxTimestamp]],
    });

    const result = await getMaxTimestampFromData({
      esClient,
      log,
      tempIndices: ['snapshot-loader-temp-logs-1', 'snapshot-loader-temp-logs-2'],
    });

    expect(result).toBe(maxTimestamp);
    expect(esClient.esql.query).toHaveBeenCalledWith({
      query: expect.stringContaining('MIN'),
    });
    expect(esClient.esql.query).toHaveBeenCalledWith({
      query: expect.stringContaining('snapshot-loader-temp-logs-1,snapshot-loader-temp-logs-2'),
    });
  });

  it('throws error when no values returned', async () => {
    const esClient = createMockEsClient({ values: [] });

    await expect(
      getMaxTimestampFromData({
        esClient,
        log,
        tempIndices: ['snapshot-loader-temp-logs-1'],
      })
    ).rejects.toThrow(/No @timestamp found in restored indices/);
  });
});

describe('replaySnapshot', () => {
  const createFullMockEsClient = () =>
    ({
      ingest: {
        putPipeline: jest.fn().mockResolvedValue({}),
        deletePipeline: jest.fn().mockResolvedValue({}),
      },
      reindex: jest.fn().mockResolvedValue({
        timed_out: false,
        total: 5,
        created: 5,
        failures: [],
      }),
      esql: {
        query: jest.fn().mockResolvedValue({
          columns: [],
          values: [['2024-01-15T11:00:00.000Z', '2024-01-15T12:00:00.000Z']],
        }),
      },
      snapshot: {
        get: jest.fn().mockResolvedValue({
          snapshots: [
            {
              snapshot: 'test-snap',
              indices: ['.ds-logs-app-default-2024.01.01-000001'],
              start_time: '2024-01-01T00:00:00.000Z',
              end_time: '2024-01-01T01:00:00.000Z',
              state: 'SUCCESS',
            },
          ],
        }),
        restore: jest.fn().mockResolvedValue({
          snapshot: {
            indices: ['snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001'],
          },
        }),
        deleteRepository: jest.fn().mockResolvedValue({}),
      },
      cluster: {
        health: jest.fn().mockResolvedValue({ timed_out: false }),
      },
      indices: {
        delete: jest.fn().mockResolvedValue({}),
        getDataStream: jest
          .fn()
          .mockRejectedValue(
            Object.assign(new Error('index_not_found_exception'), { meta: { statusCode: 404 } })
          ),
        simulateIndexTemplate: jest.fn().mockResolvedValue({
          template: { settings: { index: { mode: 'logsdb' } } },
        }),
        getIndexTemplate: jest.fn().mockResolvedValue({ index_templates: [] }),
        putIndexTemplate: jest.fn().mockResolvedValue({ acknowledged: true }),
        deleteIndexTemplate: jest.fn().mockResolvedValue({ acknowledged: true }),
        createDataStream: jest.fn().mockResolvedValue({ acknowledged: true }),
        getMapping: jest.fn().mockResolvedValue({}),
        putMapping: jest.fn().mockResolvedValue({ acknowledged: true }),
        putSettings: jest.fn().mockResolvedValue({ acknowledged: true }),
      },
      search: jest.fn().mockResolvedValue({ aggregations: { min_ts: { value: null } } }),
    }) as unknown as Client;

  const mockRepo = {
    type: 'gcs' as const,
    validate: jest.fn(),
    register: jest.fn().mockResolvedValue(undefined),
  };

  it('calls shouldUseInlineScript callback to determine reindex mode per index', async () => {
    const esClient = createFullMockEsClient();
    const shouldUseInlineScript = jest.fn((destIndex: string) => destIndex === 'logs.otel');

    (esClient.snapshot.get as unknown as jest.Mock).mockResolvedValue({
      snapshots: [
        {
          snapshot: 'test-snap',
          indices: ['logs.otel', 'logs-nginx-default'],
          start_time: '2024-01-01T00:00:00.000Z',
          end_time: '2024-01-01T01:00:00.000Z',
          state: 'SUCCESS',
        },
      ],
    });
    (esClient.snapshot.restore as unknown as jest.Mock).mockResolvedValue({
      snapshot: {
        indices: ['snapshot-loader-temp-logs.otel', 'snapshot-loader-temp-logs-nginx-default'],
      },
    });

    await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs*'],
      shouldUseInlineScript,
    });

    expect(shouldUseInlineScript).toHaveBeenCalledWith('logs.otel');
    expect(shouldUseInlineScript).toHaveBeenCalledWith('logs-nginx-default');

    const calls = (esClient.reindex as unknown as jest.Mock).mock.calls;
    const otelCall = calls.find(
      ([req]: [{ dest: { index: string } }]) => req.dest.index === 'logs.otel'
    );
    expect(otelCall[0].script).toBeDefined();
    expect(otelCall[0].dest).not.toHaveProperty('pipeline');

    const nginxCall = calls.find(
      ([req]: [{ dest: { index: string } }]) => req.dest.index === 'logs-nginx-default'
    );
    expect(nginxCall[0].dest.pipeline).toBeDefined();
    expect(nginxCall[0].script).toBeUndefined();
  });

  it('reads the clock once and shares it between the pipeline and inline-script reindexes', async () => {
    const esClient = createFullMockEsClient();
    (esClient.snapshot.get as unknown as jest.Mock).mockResolvedValue({
      snapshots: [
        {
          snapshot: 'test-snap',
          indices: ['logs.otel', 'logs-nginx-default'],
          start_time: '2024-01-01T00:00:00.000Z',
          end_time: '2024-01-01T01:00:00.000Z',
          state: 'SUCCESS',
        },
      ],
    });
    (esClient.snapshot.restore as unknown as jest.Mock).mockResolvedValue({
      snapshot: {
        indices: ['snapshot-loader-temp-logs.otel', 'snapshot-loader-temp-logs-nginx-default'],
      },
    });
    let clock = Date.parse('2024-01-15T13:00:00.000Z');
    const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => (clock += 1000));

    try {
      await replaySnapshot({
        esClient,
        log,
        repository: mockRepo,
        snapshotName: 'test-snap',
        patterns: ['logs*'],
        shouldUseInlineScript: (destIndex) => destIndex === 'logs.otel',
      });
    } finally {
      dateNow.mockRestore();
    }

    const pipelineNow = (esClient.ingest.putPipeline as jest.Mock).mock.calls[0][0].processors[0]
      .script.params.now_ms;
    const inlineCall = (esClient.reindex as unknown as jest.Mock).mock.calls.find(
      ([req]: [{ dest: { index: string } }]) => req.dest.index === 'logs.otel'
    );
    expect(typeof pipelineNow).toBe('number');
    expect(inlineCall[0].script.params.now_ms).toBe(pipelineNow);
  });

  it('uses explicit pipeline when shouldUseInlineScript is not provided', async () => {
    const esClient = createFullMockEsClient();

    await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
    });

    const reindexCall = (esClient.reindex as unknown as jest.Mock).mock.calls[0][0];
    expect(reindexCall.dest.pipeline).toBeDefined();
    expect(reindexCall.script).toBeUndefined();
    expect(esClient.snapshot.restore).toHaveBeenCalledWith(
      expect.not.objectContaining({ index_settings: expect.anything() }),
      { requestTimeout: 5 * 60 * 1000 }
    );
    expect(esClient.cluster.health).not.toHaveBeenCalled();
  });

  it('copies metric mappings after beforeReindex and before reindexing', async () => {
    const esClient = createFullMockEsClient();
    (esClient.indices.getMapping as jest.Mock).mockResolvedValue({
      'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001': {
        mappings: {
          properties: {
            metrics: {
              properties: { requests_total: { type: 'double', time_series_metric: 'counter' } },
            },
          },
        },
      },
    });
    const beforeReindex = jest.fn().mockResolvedValue(undefined);

    const result = await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      beforeReindex,
    });

    const order = (fn: unknown) => (fn as jest.Mock).mock.invocationCallOrder[0];
    expect(order(beforeReindex)).toBeLessThan(order(esClient.indices.putMapping));
    expect(order(esClient.indices.putMapping)).toBeLessThan(order(esClient.reindex));
    expect(esClient.indices.putMapping).toHaveBeenCalledWith({
      index: 'logs-app-default',
      properties: {
        metrics: {
          properties: { requests_total: { type: 'double', time_series_metric: 'counter' } },
        },
      },
    });
    expect(result.success).toBe(true);
    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
  });

  it('raises look_back_time on a time series destination before reindexing', async () => {
    const esClient = createFullMockEsClient();
    (esClient.indices.simulateIndexTemplate as jest.Mock).mockResolvedValue({
      template: { settings: { index: { mode: 'time_series' } } },
    });
    (esClient.indices.getIndexTemplate as jest.Mock).mockResolvedValue({
      index_templates: [
        {
          name: 'logs@template',
          index_template: {
            index_patterns: ['logs-*'],
            priority: 100,
            composed_of: [],
            data_stream: {},
            template: { settings: { index: { mode: 'time_series' } } },
          },
        },
      ],
    });
    (esClient.search as jest.Mock).mockResolvedValue({
      aggregations: { min_ts: { value: Date.parse('2024-01-15T10:00:00.000Z') } },
    });

    await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
    });

    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        index_patterns: ['logs-app-default'],
        template: { settings: { index: { mode: 'time_series', look_back_time: '7d' } } },
      })
    );
    const templateOrder = (esClient.indices.putIndexTemplate as jest.Mock).mock
      .invocationCallOrder[0];
    const reindexOrder = (esClient.reindex as jest.Mock).mock.invocationCallOrder[0];
    expect(templateOrder).toBeLessThan(reindexOrder);
  });

  it('still reindexes when metric mappings cannot be copied', async () => {
    const esClient = createFullMockEsClient();
    (esClient.indices.getMapping as jest.Mock).mockResolvedValue({
      'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001': {
        mappings: {
          properties: {
            metrics: { properties: { x: { type: 'double', time_series_metric: 'gauge' } } },
          },
        },
      },
    });
    (esClient.indices.putMapping as jest.Mock).mockRejectedValue(
      new Error('illegal_argument_exception: mapper [metrics.x] cannot be changed')
    );

    const result = await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
    });

    expect(esClient.reindex).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('invokes beforeReindex with correct params after restore and before reindex', async () => {
    const esClient = createFullMockEsClient();
    const beforeReindex = jest.fn();

    await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      beforeReindex,
    });

    expect(beforeReindex).toHaveBeenCalledTimes(1);
    expect(beforeReindex).toHaveBeenCalledWith(
      expect.objectContaining({
        esClient,
        log,
        originalIndices: expect.arrayContaining(['.ds-logs-app-default-2024.01.01-000001']),
        restoredIndices: expect.any(Array),
        destinationIndices: expect.arrayContaining(['logs-app-default']),
      })
    );

    const restoreOrder = (esClient.snapshot.restore as unknown as jest.Mock).mock
      .invocationCallOrder[0];
    const reindexOrder = (esClient.reindex as unknown as jest.Mock).mock.invocationCallOrder[0];
    expect(restoreOrder).toBeLessThan(reindexOrder);
  });

  it('passes index settings to restore and cleans up restored names after a health timeout', async () => {
    const esClient = createFullMockEsClient();
    (esClient.cluster.health as unknown as jest.Mock).mockResolvedValue({ timed_out: true });
    const indexSettings = {
      'index.number_of_replicas': 0,
      'index.auto_expand_replicas': '0-1',
    };

    const result = await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      indexSettings,
    });

    expect(esClient.snapshot.restore).toHaveBeenCalledWith(
      expect.objectContaining({ index_settings: indexSettings }),
      { requestTimeout: 5 * 60 * 1000 }
    );
    expect(esClient.indices.delete).toHaveBeenCalledWith({
      index: 'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001',
      ignore_unavailable: true,
    });
    expect(esClient.esql.query).not.toHaveBeenCalled();
    expect(result.restoredIndices).toEqual([
      'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001',
    ]);
    expect(result.errors).toEqual([
      'Restored indices did not become active within 120 seconds: snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001',
    ]);
  });

  it('does not delete a pre-existing temp index when restore fails', async () => {
    const esClient = createFullMockEsClient();
    (esClient.snapshot.restore as unknown as jest.Mock).mockRejectedValue(
      new Error('resource_already_exists_exception: temp index already exists')
    );

    const result = await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      indexSettings: { 'index.auto_expand_replicas': '0-1' },
    });

    expect(esClient.cluster.health).not.toHaveBeenCalled();
    expect(esClient.indices.delete).not.toHaveBeenCalled();
    expect(result.restoredIndices).toEqual([]);
    expect(result.errors).toEqual(['resource_already_exists_exception: temp index already exists']);
  });

  it('cleans up restored indices when the health request fails', async () => {
    const esClient = createFullMockEsClient();
    (esClient.cluster.health as unknown as jest.Mock).mockRejectedValue(
      new Error('health request failed')
    );

    const result = await replaySnapshot({
      esClient,
      log,
      repository: mockRepo,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      indexSettings: { 'index.auto_expand_replicas': '0-1' },
    });

    expect(esClient.indices.delete).toHaveBeenCalledWith({
      index: 'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001',
      ignore_unavailable: true,
    });
    expect(esClient.esql.query).not.toHaveBeenCalled();
    expect(result.restoredIndices).toEqual([
      'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001',
    ]);
    expect(result.errors).toEqual(['health request failed']);
  });
});
