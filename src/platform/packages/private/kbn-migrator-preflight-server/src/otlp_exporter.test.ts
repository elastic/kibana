/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { Server, ServerCredentials } from '@grpc/grpc-js';
import {
  MIGRATION_METER_SCOPE,
  MIGRATION_MIGRATOR_ATTR,
  MIGRATION_TIME_METRIC_NAME,
  exportMigrationMetrics,
  resolveOtlpExporters,
} from './otlp_exporter';
import { buildOtlpResourceAttributes } from './otlp_resources';
import type { PrefixVerificationTiming } from './zdt_verifier';

const sampleTimings: readonly PrefixVerificationTiming[] = [
  {
    indexPrefix: '.kibana',
    currentIndex: '.kibana_001',
    durationMs: 12.5,
    startTimeHr: [1_700_000_000, 100_000_000],
    endTimeHr: [1_700_000_000, 112_500_000],
  },
];

describe('otlp_resources and otlp_exporter', () => {
  const tempDirs: string[] = [];
  const createTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'kbn-preflight-otlp-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    tempDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  it('builds OTel resource attributes with globalLabels, git_rev, kibana_uuid, and no process.command_args', () => {
    const dataDir = createTempDir();
    writeFileSync(join(dataDir, 'uuid'), 'uuid-from-disk\n', 'utf8');

    const attrs = buildOtlpResourceAttributes({
      config: {},
      userRawConfig: {
        elastic: {
          apm: {
            serviceName: 'kibana-serverless',
            environment: 'staging',
            globalLabels: { project_id: 'proj-1', nested: { region: 'us-east-1' } },
          },
        },
      },
      packageVersion: '9.4.0',
      gitRev: 'deadbeef1234567890',
      dataPath: dataDir,
      env: {
        OTEL_RESOURCE_ATTRIBUTES: 'cloud.provider=aws,custom.tag=v1',
        ELASTIC_APM_GLOBAL_LABELS: 'tier=gold',
      },
      argv: ['node', 'dist.js', '--secret=123'],
    });

    expect(attrs['telemetry.sdk.language']).toBe('nodejs');
    expect(attrs['service.name']).toBe('kibana-serverless');
    expect(attrs['service.version']).toBe('9.4.0');
    expect(attrs['deployment.environment.name']).toBe('staging');
    expect(attrs['service.instance.id']).toBe('uuid-from-disk');
    expect(attrs['cloud.provider']).toBe('aws');
    expect(attrs['custom.tag']).toBe('v1');
    expect(attrs.project_id).toBe('proj-1');
    expect(attrs['labels.project_id']).toBe('proj-1');
    expect(attrs['nested.region']).toBe('us-east-1');
    expect(attrs['labels.nested.region']).toBe('us-east-1');
    expect(attrs.git_rev).toBe('deadbeef1234567890');
    expect(attrs['labels.git_rev']).toBe('deadbeef1234567890');
    expect(attrs.kibana_uuid).toBe('uuid-from-disk');
    expect(attrs['labels.kibana_uuid']).toBe('uuid-from-disk');
    expect(attrs.tier).toBe('gold');
    expect(attrs['labels.tier']).toBe('gold');
    expect(attrs['process.args_count']).toBe(3);
    expect(attrs['process.command_args']).toBeUndefined();
  });

  it('resolves telemetry.metrics.exporters and BWC monitoring_collection gRPC exporter from userRawConfig', () => {
    const exporters = resolveOtlpExporters({
      config: {
        monitoring_collection: { enabled: false },
        telemetry: {
          metrics: {
            enabled: true,
            exporters: [
              { http: { url: 'http://collector:4318/v1/metrics', headers: { 'x-h': '1' } } },
              {
                proto: {
                  url: 'http://collector:4318/v1/metrics',
                  temporalityPreference: 'cumulative',
                },
              },
            ],
          },
        },
      },
      userRawConfig: {},
      env: {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://grpc-collector:4317',
      },
    });

    expect(exporters).toEqual([
      {
        protocol: 'http',
        url: 'http://collector:4318/v1/metrics',
        headers: { 'x-h': '1' },
        temporalityPreference: 'delta',
      },
      {
        protocol: 'proto',
        url: 'http://collector:4318/v1/metrics',
        headers: {},
        temporalityPreference: 'cumulative',
      },
      {
        protocol: 'grpc',
        url: 'http://grpc-collector:4317',
        headers: {},
        temporalityPreference: 'cumulative',
      },
    ]);

    const disabledMonitoring = resolveOtlpExporters({
      config: { monitoring_collection: { enabled: false } },
      userRawConfig: { monitoring_collection: { enabled: false } },
      env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://grpc-collector:4317' },
    });
    expect(disabledMonitoring).toEqual([]);
  });

  it('exports valid OTLP JSON over http and valid OTLP protobuf over proto', async () => {
    const received: Array<{
      readonly contentType?: string;
      readonly auth?: string;
      readonly body: Buffer;
    }> = [];

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push({
          contentType: req.headers['content-type'],
          auth: req.headers.authorization,
          body: Buffer.concat(chunks),
        });
        res.writeHead(200);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/v1/metrics`;

    try {
      await exportMigrationMetrics({
        config: {
          telemetry: {
            metrics: {
              enabled: true,
              exporters: [
                { http: { url, headers: { Authorization: 'ApiKey test-http' } } },
                { proto: { url, headers: { Authorization: 'ApiKey test-proto' } } },
              ],
            },
          },
          monitoring_collection: { enabled: false },
        },
        userRawConfig: { monitoring_collection: { enabled: false } },
        prefixTimings: sampleTimings,
        packageVersion: '9.4.0',
        env: {},
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    expect(received).toHaveLength(2);
    const jsonReq = received.find((r) => r.contentType === 'application/json');
    const protoReq = received.find((r) => r.contentType === 'application/x-protobuf');

    expect(jsonReq?.auth).toBe('ApiKey test-http');
    const parsed = JSON.parse(jsonReq!.body.toString('utf8'));
    const scopeMetrics = parsed.resourceMetrics[0].scopeMetrics[0];
    expect(scopeMetrics.scope.name).toBe(MIGRATION_METER_SCOPE);
    expect(scopeMetrics.metrics[0].name).toBe(MIGRATION_TIME_METRIC_NAME);
    expect(scopeMetrics.metrics[0].unit).toBe('ms');
    expect(scopeMetrics.metrics[0].histogram.aggregationTemporality).toBe(1);
    expect(scopeMetrics.metrics[0].histogram.dataPoints[0].attributes).toEqual([
      { key: MIGRATION_MIGRATOR_ATTR, value: { stringValue: '.kibana' } },
    ]);
    expect(scopeMetrics.metrics[0].histogram.dataPoints[0].sum).toBe(12.5);

    expect(protoReq?.auth).toBe('ApiKey test-proto');
    expect(protoReq!.body.byteLength).toBeGreaterThan(20);
    expect(protoReq!.body.toString('utf8')).toContain(MIGRATION_TIME_METRIC_NAME);
  });

  it('exports metrics over lazy-loaded gRPC exporter', async () => {
    let grpcBytesReceived = 0;
    let receivedHeader: string | undefined;

    const grpcServer = new Server();
    grpcServer.addService(
      {
        export: {
          path: '/opentelemetry.proto.collector.metrics.v1.MetricsService/Export',
          requestStream: false,
          responseStream: false,
          requestSerialize: (value: Buffer) => value,
          requestDeserialize: (value: Buffer) => value,
          responseSerialize: (value: Buffer) => value,
          responseDeserialize: (value: Buffer) => value,
        },
      },
      {
        export: (
          call: { request: Buffer; metadata: { get: (k: string) => unknown[] } },
          callback: (err: Error | null, res: Buffer) => void
        ) => {
          grpcBytesReceived = call.request.byteLength;
          receivedHeader = String(call.metadata.get('x-custom-grpc')[0] ?? '');
          callback(null, Buffer.alloc(0));
        },
      }
    );

    const boundPort = await new Promise<number>((resolve, reject) => {
      grpcServer.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (err, port) =>
        err ? reject(err) : resolve(port)
      );
    });

    try {
      await exportMigrationMetrics({
        config: {
          monitoring_collection: { enabled: false },
          telemetry: { metrics: { enabled: false } },
        },
        userRawConfig: {
          monitoring_collection: {
            opentelemetry: {
              metrics: {
                otlp: {
                  url: `http://127.0.0.1:${boundPort}`,
                  headers: { 'x-custom-grpc': 'grpc-ok' },
                },
              },
            },
          },
        },
        prefixTimings: sampleTimings,
        packageVersion: '9.4.0',
        env: {},
        timeoutMs: 2_000,
      });
    } finally {
      await new Promise<void>((resolve) => grpcServer.tryShutdown(() => resolve()));
    }

    expect(grpcBytesReceived).toBeGreaterThan(20);
    expect(receivedHeader).toBe('grpc-ok');
  });

  it('enforces bounded nonfatal timeout when OTLP endpoint hangs', async () => {
    const sockets = new Set<{ destroy: () => void }>();
    const hangingServer = http.createServer((_req, _res) => {
      // Intentionally never respond.
    });
    hangingServer.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });

    await new Promise<void>((resolve) => hangingServer.listen(0, '127.0.0.1', () => resolve()));
    const { port } = hangingServer.address() as AddressInfo;

    const start = performance.now();
    try {
      await exportMigrationMetrics({
        config: {
          telemetry: {
            metrics: {
              enabled: true,
              exporters: [{ http: { url: `http://127.0.0.1:${port}/v1/metrics` } }],
            },
          },
          monitoring_collection: { enabled: false },
        },
        userRawConfig: { monitoring_collection: { enabled: false } },
        prefixTimings: sampleTimings,
        packageVersion: '9.4.0',
        env: {},
        timeoutMs: 150,
      });
    } finally {
      sockets.forEach((s) => s.destroy());
      await new Promise<void>((resolve) => hangingServer.close(() => resolve()));
    }

    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(800);
  });
});
