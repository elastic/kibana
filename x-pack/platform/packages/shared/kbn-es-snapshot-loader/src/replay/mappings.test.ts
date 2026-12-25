/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import { ToolingLog } from '@kbn/tooling-log';
import {
  LIVE_LOOK_AHEAD_TIME,
  MAX_LOOK_BACK_TIME,
  copySourceMappings,
  metricProperties,
} from './mappings';

const log = new ToolingLog({ level: 'silent', writeTo: { write: () => {} } });

const counter = { type: 'double', time_series_metric: 'counter' };
const histogram = { type: 'histogram', time_series_metric: 'histogram' };

const sourceMapping = {
  '@timestamp': { type: 'date' },
  attributes: {
    type: 'passthrough',
    priority: 20,
    properties: { 'http.status_code': { type: 'keyword', time_series_dimension: true } },
  },
  metrics: {
    type: 'passthrough',
    priority: 10,
    dynamic: 'true',
    properties: { requests_total: counter, latency: histogram },
  },
} as Record<string, MappingProperty>;

const keptMapping = {
  metrics: {
    type: 'passthrough',
    priority: 10,
    properties: { requests_total: counter, latency: histogram },
  },
};

const missingDataStream = Object.assign(new Error('index_not_found_exception'), {
  meta: { statusCode: 404 },
});

const metricsTemplate = {
  name: 'metrics-otel@template',
  index_template: {
    index_patterns: ['metrics-*.otel-*'],
    composed_of: ['metrics-otel@custom'],
    priority: 120,
    data_stream: { hidden: false },
    ignore_missing_component_templates: ['metrics-otel@custom'],
    template: { settings: { index: { mode: 'time_series' } } },
  },
};

const createMockEsClient = (
  mappingsByIndex: Record<string, Record<string, unknown>>,
  indexMode = 'logsdb'
): Client =>
  ({
    indices: {
      createDataStream: jest.fn().mockResolvedValue({ acknowledged: true }),
      getDataStream: jest.fn().mockRejectedValue(missingDataStream),
      simulateIndexTemplate: jest.fn().mockResolvedValue({
        template: { settings: { index: { mode: indexMode } } },
      }),
      getIndexTemplate: jest.fn().mockResolvedValue({
        index_templates: [
          {
            name: 'logs@template',
            index_template: { index_patterns: ['logs-*'], priority: 200, composed_of: [] },
          },
          {
            name: 'metrics-low@template',
            index_template: {
              index_patterns: ['metrics-*.otel-*'],
              priority: 100,
              composed_of: ['metrics-low@custom'],
            },
          },
          metricsTemplate,
        ],
      }),
      putIndexTemplate: jest.fn().mockResolvedValue({ acknowledged: true }),
      deleteIndexTemplate: jest.fn().mockResolvedValue({ acknowledged: true }),
      getMapping: jest.fn(async ({ index }: { index: string }) => ({
        [index]: { mappings: { properties: mappingsByIndex[index] } },
      })),
      putMapping: jest.fn().mockResolvedValue({ acknowledged: true }),
      putSettings: jest.fn().mockResolvedValue({ acknowledged: true }),
    },
    search: jest.fn().mockResolvedValue({ aggregations: { min_ts: { value: null } } }),
  }) as unknown as Client;

const metricsSource = (generation: string) =>
  `snapshot-loader-temp-.ds-metrics-app.otel-2026-04-19-2026.04.19-${generation}`;
const metricsOriginal = (generation: string) =>
  `.ds-metrics-app.otel-2026-04-19-2026.04.19-${generation}`;

describe('metricProperties', () => {
  it('keeps only time_series_metric fields, with the parent type, priority and children', () => {
    expect(metricProperties(sourceMapping)).toEqual(keptMapping);
  });
});

describe('copySourceMappings', () => {
  it('creates each destination data stream and copies the metric mappings once per distinct mapping', async () => {
    const esClient = createMockEsClient({
      [metricsSource('000001')]: sourceMapping,
      [metricsSource('000002')]: sourceMapping,
      'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001': { message: { type: 'text' } },
    });

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [
        metricsSource('000001'),
        metricsSource('000002'),
        'snapshot-loader-temp-.ds-logs-app-default-2024.01.01-000001',
      ],
      originalIndices: [
        metricsOriginal('000001'),
        metricsOriginal('000002'),
        '.ds-logs-app-default-2024.01.01-000001',
      ],
    });

    expect(esClient.indices.createDataStream).toHaveBeenCalledTimes(2);
    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
    expect(esClient.indices.putMapping).toHaveBeenCalledWith({
      index: 'metrics-app.otel-2026-04-19',
      properties: keptMapping,
    });
  });

  it('skips plain indices and tolerates an existing destination data stream', async () => {
    const esClient = createMockEsClient({
      'snapshot-loader-temp-metrics-plain': sourceMapping,
      [metricsSource('000001')]: sourceMapping,
    });
    (esClient.indices.createDataStream as jest.Mock).mockRejectedValue(
      new Error('resource_already_exists_exception: data stream already exists')
    );

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: ['snapshot-loader-temp-metrics-plain', metricsSource('000001')],
      originalIndices: ['metrics-plain', metricsOriginal('000001')],
    });

    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
  });

  it('leaves a stream to the reindex when the cluster has no template for it', async () => {
    const esClient = createMockEsClient({ [metricsSource('000001')]: sourceMapping });
    (esClient.indices.createDataStream as jest.Mock).mockRejectedValue(
      new Error('illegal_argument_exception: no matching index template found for data stream')
    );

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
    });

    expect(esClient.indices.getMapping).not.toHaveBeenCalled();
    expect(esClient.indices.putMapping).not.toHaveBeenCalled();
  });

  it('continues with the other backing indices when a mapping cannot be applied', async () => {
    const otherMapping = { metrics: { properties: { errors_total: counter } } };
    const esClient = createMockEsClient({
      [metricsSource('000001')]: sourceMapping,
      [metricsSource('000002')]: otherMapping,
    });
    (esClient.indices.putMapping as jest.Mock)
      .mockRejectedValueOnce(
        new Error('illegal_argument_exception: mapper [metrics.latency] cannot be changed')
      )
      .mockResolvedValue({ acknowledged: true });

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [metricsSource('000001'), metricsSource('000002')],
      originalIndices: [metricsOriginal('000001'), metricsOriginal('000002')],
    });

    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(2);
    expect(esClient.indices.putMapping).toHaveBeenLastCalledWith({
      index: 'metrics-app.otel-2026-04-19',
      properties: otherMapping,
    });
  });

  it('continues with the other streams when a source mapping cannot be read', async () => {
    const esClient = createMockEsClient({
      [metricsSource('000001')]: sourceMapping,
      'snapshot-loader-temp-.ds-metrics-other.otel-default-2026.04.19-000001': sourceMapping,
    });
    (esClient.indices.getMapping as jest.Mock).mockRejectedValueOnce(
      new Error('Request timed out')
    );

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [
        metricsSource('000001'),
        'snapshot-loader-temp-.ds-metrics-other.otel-default-2026.04.19-000001',
      ],
      originalIndices: [
        metricsOriginal('000001'),
        '.ds-metrics-other.otel-default-2026.04.19-000001',
      ],
    });

    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
    expect(esClient.indices.putMapping).toHaveBeenCalledWith({
      index: 'metrics-other.otel-default',
      properties: keptMapping,
    });
  });

  it('sets look_back_time to 7d on a template before creating a time series data stream', async () => {
    const esClient = createMockEsClient(
      { [metricsSource('000001')]: sourceMapping },
      'time_series'
    );
    const newest = Date.parse('2026-04-21T23:59:59.207Z');
    (esClient.search as jest.Mock).mockResolvedValue({
      aggregations: { min_ts: { value: newest - 24 * 60 * 60 * 1000 } },
    });

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
      maxTimestamp: '2026-04-21T23:59:59.207Z',
    });

    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith({
      name: 'snapshot-loader-time-series-window',
      index_patterns: ['metrics-app.otel-2026-04-19'],
      composed_of: ['metrics-otel@custom'],
      priority: 121,
      data_stream: { hidden: false },
      ignore_missing_component_templates: ['metrics-otel@custom'],
      template: {
        settings: { index: { mode: 'time_series', look_back_time: MAX_LOOK_BACK_TIME } },
      },
    });
    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
    const templateOrder = (esClient.indices.putIndexTemplate as jest.Mock).mock
      .invocationCallOrder[0];
    const createOrder = (esClient.indices.createDataStream as jest.Mock).mock
      .invocationCallOrder[0];
    const deleteOrder = (esClient.indices.deleteIndexTemplate as jest.Mock).mock
      .invocationCallOrder[0];
    const mappingOrder = (esClient.indices.putMapping as jest.Mock).mock.invocationCallOrder[0];
    expect(templateOrder).toBeLessThan(createOrder);
    expect(createOrder).toBeLessThan(deleteOrder);
    expect(deleteOrder).toBeLessThan(mappingOrder);
  });

  it('warns when a time series stream is older than the maximum look back', async () => {
    const lines: string[] = [];
    const warningLog = new ToolingLog({
      level: 'warning',
      writeTo: { write: (chunk: string) => lines.push(chunk) },
    });
    const esClient = createMockEsClient(
      { [metricsSource('000001')]: sourceMapping },
      'time_series'
    );
    (esClient.search as jest.Mock).mockResolvedValue({
      aggregations: { min_ts: { value: Date.parse('2026-04-01T00:00:00.000Z') } },
    });

    await copySourceMappings({
      esClient,
      log: warningLog,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
      maxTimestamp: '2026-04-21T23:59:59.207Z',
    });

    expect(lines.join('\n')).toContain('more than 7d older');
    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledTimes(1);
  });

  it('leaves an existing time series data stream on the window it was created with', async () => {
    const lines: string[] = [];
    const warningLog = new ToolingLog({
      level: 'warning',
      writeTo: { write: (chunk: string) => lines.push(chunk) },
    });
    const esClient = createMockEsClient(
      { [metricsSource('000001')]: sourceMapping },
      'time_series'
    );
    (esClient.indices.getDataStream as jest.Mock).mockResolvedValue({
      data_streams: [{ name: 'metrics-app.otel-2026-04-19' }],
    });

    await copySourceMappings({
      esClient,
      log: warningLog,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
      maxTimestamp: '2026-04-21T23:59:59.207Z',
    });

    expect(lines.join('\n')).toContain('already exists');
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.indices.createDataStream).not.toHaveBeenCalled();
    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
  });

  it('sets look_ahead_time to 30m for live and does not change look_back_time', async () => {
    const esClient = createMockEsClient(
      { [metricsSource('000001')]: sourceMapping },
      'time_series'
    );

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
      timeSeriesWindow: 'live',
    });

    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledTimes(1);
    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        template: {
          settings: { index: { mode: 'time_series', look_ahead_time: LIVE_LOOK_AHEAD_TIME } },
        },
      })
    );
    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
  });

  it('warns and still copies mappings when the live window template cannot be installed', async () => {
    const esClient = createMockEsClient(
      { [metricsSource('000001')]: sourceMapping },
      'time_series'
    );
    (esClient.indices.putIndexTemplate as jest.Mock).mockRejectedValue(
      new Error('illegal_argument_exception: failed to parse setting')
    );

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
      timeSeriesWindow: 'live',
    });

    expect(esClient.indices.createDataStream).toHaveBeenCalledTimes(1);
    expect(esClient.indices.deleteIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
  });

  it('still copies mappings when look_back_time cannot be set on the template', async () => {
    const esClient = createMockEsClient(
      { [metricsSource('000001')]: sourceMapping },
      'time_series'
    );
    (esClient.indices.putIndexTemplate as jest.Mock).mockRejectedValue(
      new Error('illegal_argument_exception: failed to parse setting')
    );

    await copySourceMappings({
      esClient,
      log,
      restoredIndices: [metricsSource('000001')],
      originalIndices: [metricsOriginal('000001')],
      maxTimestamp: '2026-04-21T23:59:59.207Z',
    });

    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
    expect(esClient.search).not.toHaveBeenCalled();
  });
});
