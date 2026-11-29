/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import ecsPackageJson from '@elastic/ecs/package.json';
import { getConfigPath, isPlainRecord } from './config_path';

export const ECS_VERSION = ecsPackageJson.version;

const REDACTED = '[REDACTED]';

const SECRET_CONFIG_PATHS: readonly string[] = [
  'elasticsearch.password',
  'elasticsearch.serviceAccountToken',
  'elasticsearch.ssl.keyPassphrase',
  'elasticsearch.ssl.keystore.password',
  'elasticsearch.ssl.truststore.password',
  'elastic.apm.secretToken',
  'elastic.apm.apiKey',
];

const SENSITIVE_HEADER_PATTERN = /(authorization|api[-_]?key|token|secret|password|cookie)/i;

const URL_USERINFO_PATTERN = /([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic|ApiKey)\s+[A-Za-z0-9._~+/=-]+/gi;
const KEY_VALUE_SECRET_PATTERN =
  /((?:password|passphrase|keyPassphrase|serviceAccountToken|secretToken|apiKey|api_key|authorization|x-api-key|token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;

const collectHeaderSecrets = (headers: unknown): readonly string[] => {
  if (!isPlainRecord(headers)) {
    return [];
  }
  return Object.entries(headers)
    .filter(([key, value]) => SENSITIVE_HEADER_PATTERN.test(key) && typeof value === 'string')
    .map(([, value]) => value as string);
};

const collectExporterHeaderSecrets = (config: Record<string, unknown>): readonly string[] => {
  const exporters = getConfigPath(config, 'telemetry.metrics.exporters');
  const list = Array.isArray(exporters) ? exporters : exporters !== undefined ? [exporters] : [];
  const monitoringHeaders = getConfigPath(
    config,
    'monitoring_collection.opentelemetry.metrics.otlp.headers'
  );

  return [
    ...collectHeaderSecrets(monitoringHeaders),
    ...list.flatMap((entry) => {
      if (!isPlainRecord(entry)) {
        return [];
      }
      return Object.values(entry).flatMap((variant) =>
        isPlainRecord(variant) ? collectHeaderSecrets(variant.headers) : []
      );
    }),
  ];
};

const collectUrlSecrets = (config: Record<string, unknown>): readonly string[] => {
  const hosts = getConfigPath(config, 'elasticsearch.hosts');
  const hostList = typeof hosts === 'string' ? [hosts] : Array.isArray(hosts) ? hosts : [];
  return hostList.flatMap((host) => {
    if (typeof host !== 'string') {
      return [];
    }
    try {
      const parsed = new URL(host);
      return [parsed.password, parsed.username].filter((val) => val.length > 0);
    } catch {
      return [];
    }
  });
};

/** Extracts configured credential values so fallback log output can scrub literal matches. */
export const collectSecretsFromConfig = (
  ...configs: ReadonlyArray<Record<string, unknown> | undefined>
): readonly string[] => {
  const rawSecrets = configs.flatMap((config) => {
    if (!config) {
      return [];
    }
    const directSecrets = SECRET_CONFIG_PATHS.map((path) => getConfigPath(config, path)).flatMap(
      (value) => (typeof value === 'string' || typeof value === 'number' ? [String(value)] : [])
    );
    const esHeaderSecrets = collectHeaderSecrets(
      getConfigPath(config, 'elasticsearch.customHeaders')
    );
    const exporterHeaderSecrets = collectExporterHeaderSecrets(config);
    const urlSecrets = collectUrlSecrets(config);

    return [...directSecrets, ...esHeaderSecrets, ...exporterHeaderSecrets, ...urlSecrets];
  });

  return [...new Set(rawSecrets.filter((secret) => secret.length >= 4))].sort(
    (a, b) => b.length - a.length
  );
};

/** Redacts URL credentials, auth tokens, secret key/value pairs, and known literal secrets from log text. */
export const redactSensitiveText = (
  input: string,
  knownSecrets: readonly string[] = []
): string => {
  const patternRedacted = input
    .replace(URL_USERINFO_PATTERN, `$1${REDACTED}@`)
    .replace(AUTH_SCHEME_PATTERN, `$1 ${REDACTED}`)
    .replace(KEY_VALUE_SECRET_PATTERN, `$1${REDACTED}`);

  return knownSecrets.reduce(
    (acc, secret) => (secret.length >= 4 ? acc.split(secret).join(REDACTED) : acc),
    patternRedacted
  );
};

export interface EcsLogOptions {
  readonly level: 'INFO' | 'WARN' | 'ERROR';
  readonly logger: string;
  readonly message: string;
  readonly serviceVersion: string;
  readonly clusterUuid?: string;
  readonly executionPath: 'fast_path' | 'fallback';
  readonly fallbackReason?: string;
  readonly durationMs?: number;
  readonly knownSecrets?: readonly string[];
  readonly now?: () => Date;
}

export interface EcsLogRecord {
  readonly ecs: { readonly version: string };
  readonly '@timestamp': string;
  readonly message: string;
  readonly log: { readonly level: string; readonly logger: string };
  readonly process: { readonly pid: number; readonly uptime: number };
  readonly service: {
    readonly id?: string;
    readonly type: 'kibana';
    readonly version: string;
    readonly state: 'initializing';
    readonly node: { readonly roles: readonly ['migrator'] };
  };
  readonly kibana: {
    readonly migrator: {
      readonly execution_path: 'fast_path' | 'fallback';
      readonly fallback_reason?: string;
      readonly duration_ms?: number;
    };
  };
}

/** Builds a Kibana-compatible ECS log record without loading moment-timezone. */
export const buildEcsLogRecord = ({
  level,
  logger,
  message,
  serviceVersion,
  clusterUuid,
  executionPath,
  fallbackReason,
  durationMs,
  knownSecrets = [],
  now = () => new Date(),
}: EcsLogOptions): EcsLogRecord => ({
  ecs: { version: ECS_VERSION },
  '@timestamp': now().toISOString(),
  message: redactSensitiveText(message, knownSecrets),
  log: {
    level,
    logger,
  },
  process: {
    pid: process.pid,
    uptime: process.uptime(),
  },
  service: {
    ...(clusterUuid ? { id: clusterUuid } : {}),
    type: 'kibana',
    version: serviceVersion,
    state: 'initializing',
    node: { roles: ['migrator'] },
  },
  kibana: {
    migrator: {
      execution_path: executionPath,
      ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
      ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
    },
  },
});

/** Writes a single-line JSON ECS log record to the provided stdout writer. */
export const writeEcsLog = (
  options: EcsLogOptions,
  writeStdout: (line: string) => void = (line) => {
    process.stdout.write(`${line}\n`);
  }
): void => {
  writeStdout(JSON.stringify(buildEcsLogRecord(options)));
};
