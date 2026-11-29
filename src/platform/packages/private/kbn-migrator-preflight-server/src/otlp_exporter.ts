/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import https from 'https';
import { getConfigPath, isPlainRecord } from './config_path';
import {
  MIGRATION_METER_SCOPE,
  MIGRATION_MIGRATOR_ATTR,
  MIGRATION_TIME_METRIC_DESCRIPTION,
  MIGRATION_TIME_METRIC_NAME,
  MIGRATION_TIME_METRIC_UNIT,
  SDK_TEMPORALITY_CUMULATIVE,
  SDK_TEMPORALITY_DELTA,
  buildOtlpJsonPayload,
  buildSdkResourceMetrics,
  type OtlpTemporality,
  type SdkResourceMetrics,
} from './otlp_payload';
import { buildOtlpResourceAttributes, type OtlpAttributes } from './otlp_resources';
import type { PrefixVerificationTiming } from './zdt_verifier';

export {
  MIGRATION_METER_SCOPE,
  MIGRATION_MIGRATOR_ATTR,
  MIGRATION_TIME_METRIC_DESCRIPTION,
  MIGRATION_TIME_METRIC_NAME,
  MIGRATION_TIME_METRIC_UNIT,
  buildOtlpJsonPayload,
  type OtlpTemporality,
};

export const DEFAULT_OTLP_EXPORT_TIMEOUT_MS = 1_000;

export type OtlpProtocol = 'http' | 'proto' | 'grpc';

export interface ResolvedOtlpExporter {
  readonly protocol: OtlpProtocol;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly temporalityPreference: OtlpTemporality;
}

export interface ExportMigrationMetricsInput {
  readonly config: Record<string, unknown>;
  readonly userRawConfig?: Record<string, unknown>;
  readonly prefixTimings: readonly PrefixVerificationTiming[];
  readonly packageVersion: string;
  readonly gitRev?: string;
  readonly dataPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly argv?: readonly string[];
  readonly timeoutMs?: number;
}

const parseHeadersRecord = (raw: unknown): Readonly<Record<string, string>> => {
  if (!isPlainRecord(raw)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
};

const parseExporterVariant = (rawEntry: unknown): ResolvedOtlpExporter | undefined => {
  if (!isPlainRecord(rawEntry)) {
    return undefined;
  }

  for (const protocol of ['grpc', 'http', 'proto'] as const) {
    const variant = rawEntry[protocol];
    if (isPlainRecord(variant) && typeof variant.url === 'string' && variant.url.length > 0) {
      const temporalityPreference: OtlpTemporality =
        variant.temporalityPreference === 'cumulative' ? 'cumulative' : 'delta';
      return {
        protocol,
        url: variant.url,
        headers: parseHeadersRecord(variant.headers),
        temporalityPreference,
      };
    }
  }

  return undefined;
};

/** Resolves active OTLP metric exporters matching Kibana init_telemetry and init_metrics gating. */
export const resolveOtlpExporters = ({
  config,
  userRawConfig,
  env = process.env,
}: {
  readonly config: Record<string, unknown>;
  readonly userRawConfig?: Record<string, unknown>;
  readonly env?: NodeJS.ProcessEnv;
}): readonly ResolvedOtlpExporter[] => {
  const metricsEnabled = getConfigPath(config, 'telemetry.metrics.enabled') === true;
  const rawExporters = getConfigPath(config, 'telemetry.metrics.exporters');
  const exporterList = Array.isArray(rawExporters)
    ? rawExporters
    : rawExporters !== undefined
    ? [rawExporters]
    : [];

  const telemetryExporters = metricsEnabled
    ? exporterList
        .map(parseExporterVariant)
        .filter((entry): entry is ResolvedOtlpExporter => entry !== undefined)
    : [];

  const monitoringSource = userRawConfig ?? config;
  const monitoringCollectionEnabled =
    getConfigPath(monitoringSource, 'monitoring_collection.enabled') !== false;

  const monitoringUrlRaw =
    getConfigPath(monitoringSource, 'monitoring_collection.opentelemetry.metrics.otlp.url') ??
    env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT ??
    env.OTEL_EXPORTER_OTLP_ENDPOINT;

  const monitoringExporters: readonly ResolvedOtlpExporter[] =
    monitoringCollectionEnabled &&
    typeof monitoringUrlRaw === 'string' &&
    monitoringUrlRaw.length > 0
      ? [
          {
            protocol: 'grpc',
            url: monitoringUrlRaw,
            headers: parseHeadersRecord(
              getConfigPath(
                monitoringSource,
                'monitoring_collection.opentelemetry.metrics.otlp.headers'
              )
            ),
            temporalityPreference:
              env.OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE?.toLowerCase() === 'delta'
                ? 'delta'
                : 'cumulative',
          },
        ]
      : [];

  return [...telemetryExporters, ...monitoringExporters];
};

const postOtlpHttp = (
  urlString: string,
  headers: Readonly<Record<string, string>>,
  contentType: string,
  payload: Uint8Array | Buffer,
  timeoutMs: number,
  activeCleanups: Array<() => void>
): Promise<void> =>
  new Promise<void>((resolve) => {
    const parsedUrl = new URL(urlString);
    const isHttps = parsedUrl.protocol === 'https:';
    const body = Buffer.from(payload);

    const req = (isHttps ? https : http).request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (isHttps ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': contentType,
          'Content-Length': String(body.byteLength),
        },
        timeout: timeoutMs,
        agent: false,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve());
        res.on('error', () => resolve());
      }
    );

    activeCleanups.push(() => {
      if (!req.destroyed) {
        req.destroy();
      }
    });

    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
    req.on('error', () => resolve());
    req.end(body);
  });

const exportViaGrpc = async (
  exporter: ResolvedOtlpExporter,
  resourceMetrics: SdkResourceMetrics,
  timeoutMs: number,
  activeCleanups: Array<() => void>
): Promise<void> => {
  const [{ OTLPMetricExporter }, { Metadata }] = await Promise.all([
    import('@opentelemetry/exporter-metrics-otlp-grpc'),
    import('@grpc/grpc-js'),
  ]);

  const metadata = new Metadata();
  Object.entries(exporter.headers).forEach(([key, value]) => {
    metadata.add(key, value);
  });

  const grpcExporter = new OTLPMetricExporter({
    url: exporter.url,
    metadata,
    timeoutMillis: timeoutMs,
    temporalityPreference:
      exporter.temporalityPreference === 'delta'
        ? SDK_TEMPORALITY_DELTA
        : SDK_TEMPORALITY_CUMULATIVE,
  });

  activeCleanups.push(() => {
    void grpcExporter.shutdown().catch(() => undefined);
  });

  await new Promise<void>((resolve) => {
    grpcExporter.export(resourceMetrics, () => {
      resolve();
    });
  });

  await grpcExporter.shutdown().catch(() => undefined);
};

const exportSingleTarget = async (
  exporter: ResolvedOtlpExporter,
  resourceAttributes: OtlpAttributes,
  prefixTimings: readonly PrefixVerificationTiming[],
  timeoutMs: number,
  activeCleanups: Array<() => void>
): Promise<void> => {
  switch (exporter.protocol) {
    case 'http': {
      const jsonPayload = buildOtlpJsonPayload(
        resourceAttributes,
        prefixTimings,
        exporter.temporalityPreference
      );
      await postOtlpHttp(
        exporter.url,
        exporter.headers,
        'application/json',
        Buffer.from(JSON.stringify(jsonPayload), 'utf8'),
        timeoutMs,
        activeCleanups
      );
      return;
    }
    case 'proto': {
      const { ProtobufMetricsSerializer } = await import('@opentelemetry/otlp-transformer');
      const resourceMetrics = buildSdkResourceMetrics(
        resourceAttributes,
        prefixTimings,
        exporter.temporalityPreference
      );
      const serialized = ProtobufMetricsSerializer.serializeRequest(resourceMetrics);
      if (serialized) {
        await postOtlpHttp(
          exporter.url,
          exporter.headers,
          'application/x-protobuf',
          serialized,
          timeoutMs,
          activeCleanups
        );
      }
      return;
    }
    case 'grpc': {
      const resourceMetrics = buildSdkResourceMetrics(
        resourceAttributes,
        prefixTimings,
        exporter.temporalityPreference
      );
      await exportViaGrpc(exporter, resourceMetrics, timeoutMs, activeCleanups);
      return;
    }
  }
};

const raceWithBoundedTimeout = async (
  work: Promise<unknown>,
  timeoutMs: number,
  onTimeout: () => void
): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      onTimeout();
      resolve();
    }, timeoutMs);
    timer.unref();
  });

  try {
    await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
};

/** Exports per-prefix migration duration histograms over configured OTLP protocols with a nonfatal timeout. */
export const exportMigrationMetrics = async ({
  config,
  userRawConfig,
  prefixTimings,
  packageVersion,
  gitRev,
  dataPath,
  env = process.env,
  argv = process.argv,
  timeoutMs = DEFAULT_OTLP_EXPORT_TIMEOUT_MS,
}: ExportMigrationMetricsInput): Promise<void> => {
  const exporters = resolveOtlpExporters({ config, userRawConfig, env });
  if (exporters.length === 0 || prefixTimings.length === 0) {
    return;
  }

  const resourceAttributes = buildOtlpResourceAttributes({
    config,
    userRawConfig,
    packageVersion,
    gitRev,
    dataPath,
    env,
    argv,
  });

  const activeCleanups: Array<() => void> = [];
  const runCleanups = () => {
    activeCleanups.forEach((cleanup) => {
      try {
        cleanup();
      } catch {
        // Ignore nonfatal cleanup failures during bounded shutdown.
      }
    });
  };

  const exportAllPromise = Promise.allSettled(
    exporters.map((exporter) =>
      exportSingleTarget(
        exporter,
        resourceAttributes,
        prefixTimings,
        timeoutMs,
        activeCleanups
      ).catch(() => undefined)
    )
  );

  await raceWithBoundedTimeout(exportAllPromise, timeoutMs, runCleanups).catch(() => undefined);
  runCleanups();
};
