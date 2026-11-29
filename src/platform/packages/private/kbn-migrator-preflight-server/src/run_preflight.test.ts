/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import type { AddressInfo } from 'net';
import { runMigratorPreflight } from './run_preflight';
import { createBaseValidConfig, createTestManifest, createZdtEsResponse } from './test_helpers';

const startServer = async (handler: http.RequestListener) => {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

describe('runMigratorPreflight', () => {
  const manifest = createTestManifest();

  it('verifies noop, emits ECS completion log, and exports OTLP HTTP metrics', async () => {
    const otlpRequests: string[] = [];
    const otlpServer = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        otlpRequests.push(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200);
        res.end();
      });
    });

    const esServer = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/') {
        res.end(JSON.stringify({ cluster_uuid: 'es-cluster-uuid-99' }));
        return;
      }
      if (req.url?.startsWith('/.kibana_*')) {
        res.end(
          JSON.stringify(
            createZdtEsResponse({
              prefix: '.kibana',
              kibanaVersion: manifest.kibanaVersion,
              mappingVersions: {
                config: '10.0.0',
                space: '10.2.0',
                'synthetics-monitor': '10.3.0',
              },
            })
          )
        );
        return;
      }
      res.end(
        JSON.stringify(
          createZdtEsResponse({
            prefix: '.kibana_alerting_cases',
            kibanaVersion: manifest.kibanaVersion,
            mappingVersions: { alert: '10.4.0', cases: '10.1.0' },
          })
        )
      );
    });

    const stdoutLines: string[] = [];

    try {
      const result = await runMigratorPreflight({
        manifest,
        config: createBaseValidConfig({
          elasticsearch: { hosts: [esServer.url] },
          migrations: { algorithm: 'zdt', useCumulativeLogger: true },
          telemetry: {
            metrics: {
              enabled: true,
              exporters: [{ http: { url: `${otlpServer.url}/v1/metrics` } }],
            },
          },
          monitoring_collection: { enabled: false },
        }),
        userRawConfig: { monitoring_collection: { enabled: false } },
        serviceVersion: '1234567890ab',
        packageVersion: '9.4.0',
        env: {},
        writeStdout: (line) => stdoutLines.push(line),
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.clusterUuid).toBe('es-cluster-uuid-99');
        expect(result.prefixes).toEqual(['.kibana', '.kibana_alerting_cases']);
      }
    } finally {
      await Promise.all([esServer.close(), otlpServer.close()]);
    }

    expect(stdoutLines).toHaveLength(1);
    const parsedLog = JSON.parse(stdoutLines[0]);
    expect(parsedLog.message).toMatch(/^Completed all migrations in \d+ms$/);
    expect(parsedLog.log).toEqual({ level: 'INFO', logger: 'savedobjects-service' });
    expect(parsedLog.service).toEqual({
      id: 'es-cluster-uuid-99',
      type: 'kibana',
      version: '1234567890ab',
      state: 'initializing',
      node: { roles: ['migrator'] },
    });
    expect(parsedLog.kibana.migrator.execution_path).toBe('fast_path');

    expect(otlpRequests).toHaveLength(1);
    const otlpPayload = JSON.parse(otlpRequests[0]);
    const dataPoints =
      otlpPayload.resourceMetrics[0].scopeMetrics[0].metrics[0].histogram.dataPoints;
    expect(dataPoints).toHaveLength(2);
  });

  it('suppresses OTLP export completely on fallback and redacts credentials in ECS fallback logs', async () => {
    let otlpCalled = false;
    const otlpServer = await startServer((_req, res) => {
      otlpCalled = true;
      res.writeHead(200);
      res.end();
    });

    const stdoutLines: string[] = [];

    try {
      const result = await runMigratorPreflight({
        manifest,
        config: createBaseValidConfig({
          elasticsearch: {
            hosts: ['http://user:supersecretpass@127.0.0.1:1'],
            serviceAccountToken: 'secret-sa-token-xyz',
          },
          telemetry: {
            metrics: {
              enabled: true,
              exporters: [{ http: { url: `${otlpServer.url}/v1/metrics` } }],
            },
          },
        }),
        userRawConfig: { monitoring_collection: { enabled: false } },
        packageVersion: manifest.kibanaVersion,
        env: {},
        writeStdout: (line) => stdoutLines.push(line),
      });

      expect(result.ok).toBe(false);
    } finally {
      await otlpServer.close();
    }

    expect(otlpCalled).toBe(false);
    expect(stdoutLines).toHaveLength(1);
    const parsedLog = JSON.parse(stdoutLines[0]);
    expect(parsedLog.kibana.migrator.execution_path).toBe('fallback');
    expect(stdoutLines[0]).not.toContain('supersecretpass');
    expect(stdoutLines[0]).not.toContain('secret-sa-token-xyz');
  });

  it('respects logging.root.level: off by emitting zero stdout lines', async () => {
    const stdoutLines: string[] = [];
    const result = await runMigratorPreflight({
      manifest,
      config: createBaseValidConfig({
        node: { roles: ['ui'] },
        logging: { root: { level: 'off' } },
      }),
      packageVersion: manifest.kibanaVersion,
      env: {},
      writeStdout: (line) => stdoutLines.push(line),
    });

    expect(result).toMatchObject({ ok: false, reason: 'invalid_node_roles' });
    expect(stdoutLines).toHaveLength(0);
  });

  it('fails closed on stale manifest kibanaVersion, commitSha mismatch, and manifest baseRootMappings drift', async () => {
    const versionMismatch = await runMigratorPreflight({
      manifest,
      config: createBaseValidConfig(),
      packageVersion: '9.7.0-SNAPSHOT',
      env: {},
      writeStdout: () => undefined,
    });
    expect(versionMismatch).toMatchObject({ ok: false, reason: 'manifest_version_mismatch' });

    const shaMismatch = await runMigratorPreflight({
      manifest,
      config: createBaseValidConfig(),
      packageVersion: '9.4.0-SNAPSHOT',
      gitRev: '0000000000000000000000000000000000000000',
      env: {},
      writeStdout: () => undefined,
    });
    expect(shaMismatch).toMatchObject({ ok: false, reason: 'manifest_commit_sha_mismatch' });

    const esServer = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/') {
        res.end(JSON.stringify({ cluster_uuid: 'es-cluster-uuid-99' }));
        return;
      }
      if (req.url?.startsWith('/.kibana_*')) {
        res.end(
          JSON.stringify(
            createZdtEsResponse({
              prefix: '.kibana',
              kibanaVersion: manifest.kibanaVersion,
              mappingVersions: {
                config: '10.0.0',
                space: '10.2.0',
                'synthetics-monitor': '10.3.0',
              },
            })
          )
        );
        return;
      }
      res.end(
        JSON.stringify(
          createZdtEsResponse({
            prefix: '.kibana_alerting_cases',
            kibanaVersion: manifest.kibanaVersion,
            mappingVersions: { alert: '10.4.0', cases: '10.1.0' },
          })
        )
      );
    });

    try {
      const driftedBaseManifest = createTestManifest({
        baseRootMappings: {
          ...manifest.baseRootMappings,
          properties: {
            ...manifest.baseRootMappings.properties,
            manifest_extra_root_field: { type: 'keyword' as const },
          },
        },
      });
      const driftResult = await runMigratorPreflight({
        manifest: driftedBaseManifest,
        config: createBaseValidConfig({ elasticsearch: { hosts: [esServer.url] } }),
        packageVersion: '9.4.0-SNAPSHOT',
        gitRev: manifest.commitSha,
        env: {},
        writeStdout: () => undefined,
      });
      expect(driftResult).toMatchObject({ ok: false, reason: 'root_mapping_drift' });
    } finally {
      await esServer.close();
    }
  });
});
