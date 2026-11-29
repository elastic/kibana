/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import os from 'os';
import { join } from 'path';
import { getConfigPath, isPlainRecord } from './config_path';

export type OtlpAttributeValue = string | number | boolean;

export type OtlpAttributes = Record<string, OtlpAttributeValue>;

export interface BuildOtlpResourceAttributesInput {
  readonly config: Record<string, unknown>;
  readonly userRawConfig?: Record<string, unknown>;
  readonly packageVersion: string;
  readonly gitRev?: string;
  readonly dataPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly argv?: readonly string[];
}

const MAX_ENV_RESOURCE_ATTR_LEN = 255;

const normalizeArch = (arch: string): string => {
  switch (arch) {
    case 'arm':
      return 'arm32';
    case 'ppc':
      return 'ppc32';
    case 'x64':
      return 'amd64';
    default:
      return arch;
  }
};

const normalizeOsType = (platform: string): string => {
  switch (platform) {
    case 'sunos':
      return 'solaris';
    case 'win32':
      return 'windows';
    default:
      return platform;
  }
};

const parseOtelResourceAttributesEnv = (raw: string | undefined): OtlpAttributes => {
  if (!raw || raw.trim() === '') {
    return {};
  }

  try {
    const entries = raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((entry) => {
        const parts = entry.split('=');
        if (parts.length !== 2) {
          throw new Error('Invalid OTEL_RESOURCE_ATTRIBUTES entry');
        }
        const key = decodeURIComponent(parts[0].trim());
        const value = decodeURIComponent(parts[1].trim());
        if (
          key.length === 0 ||
          key.length > MAX_ENV_RESOURCE_ATTR_LEN ||
          value.length > MAX_ENV_RESOURCE_ATTR_LEN
        ) {
          throw new Error('OTEL_RESOURCE_ATTRIBUTES entry exceeds limits');
        }
        return [key, value] as const;
      });
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
};

const flattenObject = (
  input: Record<string, unknown>,
  prefix: string = ''
): ReadonlyArray<readonly [string, string]> =>
  Object.entries(input).flatMap(([key, value]) => {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (value == null) {
      return [];
    }
    if (isPlainRecord(value)) {
      return flattenObject(value, nextKey);
    }
    return [[nextKey, String(value)] as const];
  });

const parseApmGlobalLabelsEnv = (raw: string | undefined): Readonly<Record<string, string>> => {
  if (!raw || raw.trim() === '') {
    return {};
  }
  return Object.fromEntries(
    raw
      .split(',')
      .map((pair) => pair.trim())
      .filter((pair) => pair.length > 0)
      .map((pair) => {
        const [key, ...rest] = pair.split('=');
        return [key.trim(), rest.join('=').trim()] as const;
      })
      .filter(([key]) => key.length > 0)
  );
};

const readKibanaUuid = (
  primaryConfig: Record<string, unknown>,
  fallbackConfig: Record<string, unknown>,
  dataPath?: string
): string | undefined => {
  const fromConfig =
    getConfigPath(primaryConfig, 'server.uuid') ?? getConfigPath(fallbackConfig, 'server.uuid');
  if (typeof fromConfig === 'string' && fromConfig.length > 0) {
    return fromConfig;
  }

  const configuredDataPath =
    getConfigPath(primaryConfig, 'path.data') ?? getConfigPath(fallbackConfig, 'path.data');
  const resolvedDataPath =
    typeof configuredDataPath === 'string' && configuredDataPath.length > 0
      ? configuredDataPath
      : dataPath;
  if (!resolvedDataPath) {
    return undefined;
  }

  try {
    const uuid = readFileSync(join(resolvedDataPath, 'uuid'), 'utf8').trim();
    return uuid.length > 0 ? uuid : undefined;
  } catch {
    return undefined;
  }
};

const getProcessOwner = (): string | undefined => {
  try {
    return os.userInfo().username;
  } catch {
    return undefined;
  }
};

const getMergedApmSection = (sourceConfig: Record<string, unknown>): Record<string, unknown> => {
  const rawApm = getConfigPath(sourceConfig, 'elastic.apm');
  if (!isPlainRecord(rawApm)) {
    return {};
  }
  const servicesOverrides = isPlainRecord(rawApm.servicesOverrides)
    ? rawApm.servicesOverrides.kibana
    : undefined;
  return isPlainRecord(servicesOverrides) ? { ...rawApm, ...servicesOverrides } : rawApm;
};

/** Builds OpenTelemetry resource attributes matching Kibana's build_otel_resources and APM config loader. */
export const buildOtlpResourceAttributes = ({
  config,
  userRawConfig,
  packageVersion,
  gitRev,
  dataPath,
  env = process.env,
  argv = process.argv,
}: BuildOtlpResourceAttributesInput): OtlpAttributes => {
  const sourceConfig = userRawConfig ?? config;
  const apmConfig = getMergedApmSection(sourceConfig);
  const processOwner = getProcessOwner();

  const detectedAttrs: OtlpAttributes = {
    ...parseOtelResourceAttributesEnv(env.OTEL_RESOURCE_ATTRIBUTES),
    ...(env.OTEL_SERVICE_NAME ? { 'service.name': env.OTEL_SERVICE_NAME } : {}),
    'host.name': os.hostname(),
    'host.arch': normalizeArch(os.arch()),
    'os.type': normalizeOsType(os.platform()),
    'os.version': os.release(),
    'process.pid': process.pid,
    'process.executable.name': process.title,
    'process.executable.path': process.execPath,
    'process.runtime.name': 'nodejs',
    'process.runtime.version': process.versions.node,
    'process.runtime.description': 'Node.js',
    'process.args_count': argv.length,
    ...(argv.length > 1 ? { 'process.command': argv[1] } : {}),
    ...(processOwner ? { 'process.owner': processOwner } : {}),
  };

  const serviceName =
    typeof apmConfig.serviceName === 'string' && apmConfig.serviceName.length > 0
      ? apmConfig.serviceName
      : env.ELASTIC_APM_SERVICE_NAME || 'kibana';
  const serviceVersion =
    typeof apmConfig.serviceVersion === 'string' && apmConfig.serviceVersion.length > 0
      ? apmConfig.serviceVersion
      : packageVersion;
  const deploymentEnv =
    env.ELASTIC_APM_ENVIRONMENT ||
    (typeof apmConfig.environment === 'string' && apmConfig.environment.length > 0
      ? apmConfig.environment
      : undefined) ||
    env.NODE_ENV ||
    'production';

  const kibanaUuid = readKibanaUuid(sourceConfig, config, dataPath);
  const configGlobalLabels = isPlainRecord(apmConfig.globalLabels)
    ? Object.fromEntries(flattenObject(apmConfig.globalLabels))
    : {};
  const mergedGlobalLabels: Record<string, string> = {
    ...(gitRev ? { git_rev: gitRev } : {}),
    ...(kibanaUuid ? { kibana_uuid: kibanaUuid } : {}),
    ...configGlobalLabels,
    ...parseApmGlobalLabelsEnv(env.ELASTIC_APM_GLOBAL_LABELS),
  };

  const expandedGlobalLabelAttrs: OtlpAttributes = Object.fromEntries(
    Object.entries(mergedGlobalLabels).flatMap(([key, value]) => [
      [key, value] as const,
      [`labels.${key}`, value] as const,
    ])
  );

  const serviceInstanceId =
    typeof apmConfig.serviceNodeName === 'string' && apmConfig.serviceNodeName.length > 0
      ? apmConfig.serviceNodeName
      : mergedGlobalLabels.kibana_uuid;

  return {
    ...detectedAttrs,
    'telemetry.sdk.language': 'nodejs',
    'service.name': serviceName,
    'service.version': serviceVersion,
    'deployment.environment.name': deploymentEnv,
    ...expandedGlobalLabelAttrs,
    ...(serviceInstanceId ? { 'service.instance.id': serviceInstanceId } : {}),
  };
};
