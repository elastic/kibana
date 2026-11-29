/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isKibanaDistributable, kibanaPackageJson } from '@kbn/repo-info';
import { getConfigPath } from './config_path';
import { validatePreflightConfig } from './config_validator';
import { collectSecretsFromConfig, writeEcsLog } from './ecs_logger';
import { createEsReadOnlyClient, parseElasticsearchConfig } from './es_client';
import { loadManifestFromFile, validateMigratorManifest, type MigratorManifest } from './manifest';
import { exportMigrationMetrics } from './otlp_exporter';
import { resolveActivePluginsAndIndices } from './plugin_resolver';
import { loadTlsOptions } from './tls_loader';
import { verifyZdtIndices } from './zdt_verifier';

export interface RunMigratorPreflightInput {
  readonly config: Record<string, unknown>;
  readonly userRawConfig?: Record<string, unknown>;
  readonly manifestPath?: string;
  readonly manifest?: MigratorManifest;
  readonly env?: NodeJS.ProcessEnv;
  readonly argv?: readonly string[];
  readonly serviceVersion?: string;
  readonly packageVersion?: string;
  readonly gitRev?: string;
  readonly dataPath?: string;
  readonly writeStdout?: (line: string) => void;
  readonly otlpTimeoutMs?: number;
}

export type RunMigratorPreflightResult =
  | {
      readonly ok: true;
      readonly clusterUuid: string;
      readonly durationMs: number;
      readonly prefixes: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly detail?: string;
      readonly clusterUuid?: string;
    };

const stripVersionQualifier = (version: string): string => version.split('-')[0];

/** Resolves Kibana's Serverless ECS service.version (12-char build SHA in distributables). */
export const resolveEcsServiceVersion = (): string =>
  isKibanaDistributable() ? kibanaPackageJson.build.sha.slice(0, 12) : 'XXXXXXXXXXXX';

/** Runs the read-only Serverless saved objects ZDT noop preflight verifier and observability parity emitters. */
export const runMigratorPreflight = async ({
  config,
  userRawConfig,
  manifestPath,
  manifest: providedManifest,
  env = process.env,
  argv = process.argv,
  serviceVersion = resolveEcsServiceVersion(),
  packageVersion = kibanaPackageJson.version,
  gitRev = isKibanaDistributable() ? kibanaPackageJson.build.sha : undefined,
  dataPath,
  writeStdout,
  otlpTimeoutMs,
}: RunMigratorPreflightInput): Promise<RunMigratorPreflightResult> => {
  const startTime = performance.now();
  const knownSecrets = collectSecretsFromConfig(config, userRawConfig);
  const loggingDisabled = getConfigPath(config, 'logging.root.level') === 'off';
  const useCumulativeLogger = getConfigPath(config, 'migrations.useCumulativeLogger') === true;

  const failClosed = (
    reason: string,
    detail?: string,
    clusterUuid?: string
  ): RunMigratorPreflightResult => {
    if (!loggingDisabled) {
      writeEcsLog(
        {
          level: 'INFO',
          logger: 'savedobjects-service',
          message: detail
            ? `Migrator preflight falling back to full Kibana (${reason}): ${detail}`
            : `Migrator preflight falling back to full Kibana (${reason})`,
          serviceVersion,
          clusterUuid,
          executionPath: 'fallback',
          fallbackReason: reason,
          knownSecrets,
        },
        writeStdout
      );
    }
    return { ok: false, reason, detail, clusterUuid };
  };

  const manifestResult =
    providedManifest !== undefined
      ? validateMigratorManifest(providedManifest)
      : loadManifestFromFile(manifestPath ?? env.KBN_MIGRATOR_MANIFEST_PATH);
  if (!manifestResult.ok) {
    return failClosed(manifestResult.reason, manifestResult.detail);
  }

  const { manifest } = manifestResult;
  const expectedKibanaVersion = stripVersionQualifier(packageVersion);
  if (manifest.kibanaVersion !== expectedKibanaVersion) {
    return failClosed(
      'manifest_version_mismatch',
      `Manifest kibanaVersion "${manifest.kibanaVersion}" does not match running Kibana version "${expectedKibanaVersion}"`
    );
  }
  if (gitRev !== undefined && manifest.commitSha !== gitRev) {
    return failClosed(
      'manifest_commit_sha_mismatch',
      `Manifest commitSha "${manifest.commitSha}" does not match build commit SHA "${gitRev}"`
    );
  }

  const configValidation = validatePreflightConfig({ config, manifest, env });
  if (!configValidation.ok) {
    return failClosed(configValidation.reason, configValidation.detail);
  }

  const pluginResolution = resolveActivePluginsAndIndices({
    config,
    manifest,
    allowlistPluginGroups: configValidation.allowlistPluginGroups,
  });
  if (!pluginResolution.ok) {
    return failClosed(pluginResolution.reason, pluginResolution.detail);
  }

  const esConfigResult = parseElasticsearchConfig(config);
  if (!esConfigResult.ok) {
    return failClosed(esConfigResult.reason, esConfigResult.detail);
  }

  const tlsResult = await loadTlsOptions(getConfigPath(config, 'elasticsearch.ssl'));
  if (!tlsResult.ok) {
    return failClosed(tlsResult.reason, tlsResult.detail);
  }

  const client = createEsReadOnlyClient({
    config: esConfigResult.config,
    kibanaVersion: manifest.kibanaVersion,
    tls: tlsResult.tls,
  });

  try {
    const verification = await verifyZdtIndices({
      client,
      kibanaVersion: manifest.kibanaVersion,
      baseRootMappings: manifest.baseRootMappings,
      activePrefixes: pluginResolution.activePrefixes,
      manifestKnownTypes: pluginResolution.manifestKnownTypes,
      removedTypes: manifest.removedTypes,
      removedTypesSet: pluginResolution.removedTypesSet,
    });
    if (!verification.ok) {
      return failClosed(verification.reason, verification.detail, verification.clusterUuid);
    }

    const durationMs = Math.round(performance.now() - startTime);
    if (!loggingDisabled) {
      if (!useCumulativeLogger) {
        verification.prefixTimings.forEach((timing) => {
          writeEcsLog(
            {
              level: 'INFO',
              logger: 'savedobjects-service',
              message: `[${
                timing.indexPrefix
              }]: Verified saved objects index is up to date (${Math.round(timing.durationMs)}ms)`,
              serviceVersion,
              clusterUuid: verification.clusterUuid,
              executionPath: 'fast_path',
              durationMs: Math.round(timing.durationMs),
              knownSecrets,
            },
            writeStdout
          );
        });
      }

      writeEcsLog(
        {
          level: 'INFO',
          logger: 'savedobjects-service',
          message: `Completed all migrations in ${durationMs}ms`,
          serviceVersion,
          clusterUuid: verification.clusterUuid,
          executionPath: 'fast_path',
          durationMs,
          knownSecrets,
        },
        writeStdout
      );
    }

    await exportMigrationMetrics({
      config,
      userRawConfig,
      prefixTimings: verification.prefixTimings,
      packageVersion,
      gitRev,
      dataPath,
      env,
      argv,
      timeoutMs: otlpTimeoutMs,
    });

    return {
      ok: true,
      clusterUuid: verification.clusterUuid,
      durationMs,
      prefixes: verification.prefixTimings.map((timing) => timing.indexPrefix),
    };
  } finally {
    client.close();
  }
};
