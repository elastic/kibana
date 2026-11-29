/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ECS_VERSION,
  buildEcsLogRecord,
  collectSecretsFromConfig,
  redactSensitiveText,
} from './ecs_logger';

describe('ecs_logger', () => {
  it('formats Kibana-compatible ECS JSON records without moment-timezone', () => {
    const fixedDate = new Date('2026-11-29T12:00:00.000Z');
    const record = buildEcsLogRecord({
      level: 'INFO',
      logger: 'savedobjects-service',
      message: 'Completed all migrations in 42ms',
      serviceVersion: 'abcdef123456',
      clusterUuid: 'cluster-uuid-1',
      executionPath: 'fast_path',
      durationMs: 42,
      now: () => fixedDate,
    });

    expect(record).toMatchObject({
      ecs: { version: ECS_VERSION },
      '@timestamp': '2026-11-29T12:00:00.000Z',
      message: 'Completed all migrations in 42ms',
      log: { level: 'INFO', logger: 'savedobjects-service' },
      service: {
        id: 'cluster-uuid-1',
        type: 'kibana',
        version: 'abcdef123456',
        state: 'initializing',
        node: { roles: ['migrator'] },
      },
      kibana: {
        migrator: {
          execution_path: 'fast_path',
          duration_ms: 42,
        },
      },
    });
    expect(typeof record.process.pid).toBe('number');
    expect(typeof record.process.uptime).toBe('number');
  });

  it('redacts URL userinfo, auth headers, secret key/value pairs, and literal config secrets', () => {
    const secrets = collectSecretsFromConfig({
      elasticsearch: {
        hosts: ['https://user1:supersecreturlpass@es.local:9200'],
        password: 'es-password-value',
        serviceAccountToken: 'AAEAAWVsYXN0aWMva2liYW5hLXRva2Vu',
        ssl: { keyPassphrase: 'my-key-passphrase' },
        customHeaders: { 'X-Api-Key': 'custom-api-key-val' },
      },
      telemetry: {
        metrics: {
          exporters: [
            {
              http: {
                url: 'http://otel:4318',
                headers: { Authorization: 'ApiKey otel-secret-123' },
              },
            },
          ],
        },
      },
    });

    const dirty = [
      'Failed connecting to https://alice:rawpw@es.example:9200',
      'Authorization: Bearer some.jwt.token',
      'Basic dXNlcjpwYXNz',
      'ApiKey abc123def',
      'keyPassphrase=my-key-passphrase',
      'token leaked: AAEAAWVsYXN0aWMva2liYW5hLXRva2Vu',
      'pwd leaked: es-password-value',
      'header leaked: custom-api-key-val',
      'otel leaked: ApiKey otel-secret-123',
    ].join(' | ');

    const scrubbed = redactSensitiveText(dirty, secrets);

    expect(scrubbed).not.toContain('rawpw');
    expect(scrubbed).not.toContain('alice');
    expect(scrubbed).not.toContain('some.jwt.token');
    expect(scrubbed).not.toContain('dXNlcjpwYXNz');
    expect(scrubbed).not.toContain('abc123def');
    expect(scrubbed).not.toContain('my-key-passphrase');
    expect(scrubbed).not.toContain('AAEAAWVsYXN0aWMva2liYW5hLXRva2Vu');
    expect(scrubbed).not.toContain('es-password-value');
    expect(scrubbed).not.toContain('custom-api-key-val');
    expect(scrubbed).not.toContain('otel-secret-123');
    expect(scrubbed).toContain('https://[REDACTED]@es.example:9200');
  });
});
