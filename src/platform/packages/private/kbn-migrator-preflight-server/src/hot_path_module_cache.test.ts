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
import { runMigratorPreflight } from '..';
import { createBaseValidConfig, createTestManifest, createZdtEsResponse } from './test_helpers';

const FORBIDDEN_HOT_PATH_MODULES: readonly string[] = [
  '@elastic/elasticsearch',
  'elastic-apm-node',
  '@grpc/grpc-js',
  '@elastic/opentelemetry-node',
  '@opentelemetry/exporter-prometheus',
  'fp-ts',
  'moment-timezone',
];

describe('hot-path module cache guard', () => {
  it('never loads heavy forbidden modules during preflight verification and HTTP/JSON OTLP export', async () => {
    const manifest = createTestManifest();
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/metrics') {
        req.resume();
        res.writeHead(200);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/') {
        res.end(JSON.stringify({ cluster_uuid: 'cache-test-cluster' }));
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

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const result = await runMigratorPreflight({
        manifest,
        config: createBaseValidConfig({
          elasticsearch: { hosts: [baseUrl] },
          telemetry: {
            metrics: {
              enabled: true,
              exporters: [{ http: { url: `${baseUrl}/v1/metrics` } }],
            },
          },
          monitoring_collection: { enabled: false },
        }),
        userRawConfig: { monitoring_collection: { enabled: false } },
        packageVersion: manifest.kibanaVersion,
        env: {},
        writeStdout: () => undefined,
      });

      expect(result.ok).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const loadedPaths = Object.keys(require.cache);
    for (const forbidden of FORBIDDEN_HOT_PATH_MODULES) {
      const pnpmToken = forbidden.replace('/', '+');
      const matching = loadedPaths.filter(
        (loadedPath) =>
          loadedPath.includes(`/node_modules/${forbidden}/`) ||
          loadedPath.includes(`/node_modules/.pnpm/${pnpmToken}@`)
      );
      expect(matching).toEqual([]);
    }
  });
});
