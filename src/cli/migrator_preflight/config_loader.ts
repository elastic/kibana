/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { accessSync, constants, existsSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { set as saferLodashSet } from '@kbn/safer-lodash-set';
import { REPO_ROOT } from '@kbn/repo-info';
import {
  VALID_SERVERLESS_MODES,
  getConfigPath as getNestedConfigPath,
  isPlainRecord,
  type ServerlessMode,
} from '@kbn/migrator-preflight-server';
import { Keystore } from '../keystore/lib/keystore';
import type { ParsedPreflightArgv } from './parse_argv';
import {
  deepClonePlain,
  mergeKeystoreLast,
  mergeWithReplaceArrays,
  readYamlConfigFiles,
} from './yaml_reader';

export { mergeKeystoreLast, mergeWithReplaceArrays, readYamlConfigFiles };

export interface PreflightPathOptions {
  readonly repoRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly configDir?: string;
  readonly dataDir?: string;
  readonly keystorePath?: string;
}

export interface LoadedPreflightConfigs {
  readonly config: Record<string, unknown>;
  readonly userRawConfig: Record<string, unknown>;
  readonly configFiles: readonly string[];
  readonly dataPath: string;
}

export type LoadPreflightConfigResult =
  | { readonly ok: true; readonly loaded: LoadedPreflightConfigs }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

const findAccessiblePath = (paths: readonly string[]): string => {
  const found = paths.find((candidate) => {
    try {
      accessSync(candidate, constants.R_OK);
      return true;
    } catch {
      return false;
    }
  });
  return found ?? paths[0];
};

/** Resolves Kibana config directory matching @kbn/utils getConfigDirectory search order. */
export const resolveConfigDirectory = (
  repoRoot: string = REPO_ROOT,
  env: NodeJS.ProcessEnv = process.env
): string => {
  const candidates = [env.KBN_PATH_CONF, join(repoRoot, 'config'), '/etc/kibana'].filter(
    (entry): entry is string => typeof entry === 'string' && entry.length > 0
  );
  return findAccessiblePath(candidates);
};

/** Resolves default kibana.yml path matching @kbn/utils getConfigPath search order. */
export const resolveDefaultConfigFile = (
  repoRoot: string = REPO_ROOT,
  env: NodeJS.ProcessEnv = process.env
): string => {
  const candidates = [
    env.KBN_PATH_CONF ? join(env.KBN_PATH_CONF, 'kibana.yml') : undefined,
    join(repoRoot, 'config/kibana.yml'),
    '/etc/kibana/kibana.yml',
  ].filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
  return findAccessiblePath(candidates);
};

/** Resolves Kibana data path matching @kbn/utils getDataPath search order. */
export const resolveDataDirectory = (repoRoot: string = REPO_ROOT): string =>
  findAccessiblePath([join(repoRoot, 'data'), '/var/lib/kibana']);

/** Resolves kibana.keystore path matching src/cli/keystore/lib/get_keystore.js. */
export const resolveKeystorePath = (configDir: string, dataDir: string): string => {
  const dataKeystore = join(dataDir, 'kibana.keystore');
  if (existsSync(dataKeystore)) {
    return dataKeystore;
  }
  return join(configDir, 'kibana.keystore');
};

const fileExists = (filePath: string): boolean => {
  try {
    return statSync(filePath).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
};

const getEnvConfigPaths = (env: NodeJS.ProcessEnv): readonly string[] => {
  const raw = env.KBN_CONFIG_PATHS;
  if (typeof raw !== 'string') {
    return [];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => resolve(entry));
};

const validateServerlessFlag = (value: unknown): ServerlessMode | undefined => {
  if (!value || value === true) {
    return undefined;
  }
  if (typeof value === 'string' && VALID_SERVERLESS_MODES.includes(value as ServerlessMode)) {
    return value as ServerlessMode;
  }
  throw new Error(
    `invalid --serverless value, must be one of ${VALID_SERVERLESS_MODES.join(', ')}`
  );
};

const resolveExistingConfig = (configDir: string, fileName: string): string | undefined => {
  const candidate = resolve(configDir, fileName);
  return fileExists(candidate) ? candidate : undefined;
};

const getServerlessSecurityTier = (
  baseConfig: Record<string, unknown>,
  extraCliOptions: Record<string, unknown>
): string | undefined => {
  const cliProductTypes = getNestedConfigPath(
    extraCliOptions,
    'xpack.securitySolutionServerless.productTypes'
  );
  if (
    Array.isArray(cliProductTypes) &&
    isPlainRecord(cliProductTypes[0]) &&
    typeof cliProductTypes[0].product_tier === 'string'
  ) {
    return cliProductTypes[0].product_tier;
  }

  const cfgProductTypes = getNestedConfigPath(
    baseConfig,
    'xpack.securitySolutionServerless.productTypes'
  );
  if (
    Array.isArray(cfgProductTypes) &&
    isPlainRecord(cfgProductTypes[0]) &&
    typeof cfgProductTypes[0].product_tier === 'string'
  ) {
    return cfgProductTypes[0].product_tier;
  }
  return undefined;
};

const getServerlessProjectTier = (
  baseConfig: Record<string, unknown>,
  extraCliOptions: Record<string, unknown>
): string | undefined => {
  const rawProducts =
    getNestedConfigPath(extraCliOptions, 'pricing.tiers.products') ??
    getNestedConfigPath(baseConfig, 'pricing.tiers.products') ??
    [];
  if (!Array.isArray(rawProducts) || rawProducts.length === 0) {
    return undefined;
  }

  const tiers = [
    ...new Set(rawProducts.map((product) => (isPlainRecord(product) ? product.tier : undefined))),
  ];
  if (tiers.length > 1) {
    throw new Error(
      'Multiple tiers found in pricing.tiers.products, the applied tier should be the same for all the products.'
    );
  }
  return typeof tiers[0] === 'string' ? tiers[0] : undefined;
};

/** Compiles the ordered Kibana config stack mirroring src/cli/serve/compile_config_stack.js. */
export const compilePreflightConfigStack = ({
  configOverrides,
  serverless,
  extraCliOptions,
  repoRoot = REPO_ROOT,
  configDir = resolveConfigDirectory(repoRoot),
  env = process.env,
}: {
  readonly configOverrides: readonly string[];
  readonly serverless?: string | true;
  readonly extraCliOptions: Record<string, unknown>;
  readonly repoRoot?: string;
  readonly configDir?: string;
  readonly env?: NodeJS.ProcessEnv;
}): { readonly configFiles: readonly string[]; readonly userConfigFiles: readonly string[] } => {
  const envConfigs = getEnvConfigPaths(env);
  const defaultConfig = resolveDefaultConfigFile(repoRoot, env);

  const selectedBase =
    configOverrides.length > 0
      ? configOverrides
      : envConfigs.length > 0
      ? envConfigs
      : fileExists(defaultConfig)
      ? [defaultConfig]
      : [];

  const userConfigFiles =
    configOverrides.length > 0 ? configOverrides : fileExists(defaultConfig) ? [defaultConfig] : [];

  const distributionDefaults = resolve(repoRoot, 'config_defaults/kibana.yml');
  const hasDistributionDefaults = fileExists(distributionDefaults);
  const initialStack = hasDistributionDefaults
    ? [distributionDefaults, ...selectedBase]
    : [...selectedBase];

  const baseForServerless = readYamlConfigFiles(initialStack, env);
  const serverlessMode =
    validateServerlessFlag(serverless ?? extraCliOptions.serverless) ??
    (typeof baseForServerless.serverless === 'string' ? baseForServerless.serverless : undefined);

  const serverlessOverlay = serverlessMode
    ? [
        resolveExistingConfig(configDir, 'serverless.yml'),
        resolveExistingConfig(configDir, `serverless.${serverlessMode}.yml`),
      ].filter((item): item is string => item !== undefined)
    : [];

  const insertIndex = hasDistributionDefaults ? 1 : 0;
  const withServerless = [
    ...initialStack.slice(0, insertIndex),
    ...serverlessOverlay,
    ...initialStack.slice(insertIndex),
  ];

  const securityTierFile =
    serverlessMode === 'security'
      ? (() => {
          const securityTier = getServerlessSecurityTier(
            readYamlConfigFiles(withServerless, env),
            extraCliOptions
          );
          return securityTier
            ? resolveExistingConfig(configDir, `serverless.${serverlessMode}.${securityTier}.yml`)
            : undefined;
        })()
      : undefined;

  const withSecurityTier = securityTierFile
    ? [...withServerless, securityTierFile]
    : withServerless;
  const evaluatedConfig = readYamlConfigFiles(withSecurityTier, env);
  const isPricingTiersEnabled =
    getNestedConfigPath(extraCliOptions, 'pricing.tiers.enabled') ??
    getNestedConfigPath(evaluatedConfig, 'pricing.tiers.enabled') ??
    false;

  const pricingTierFile =
    isPricingTiersEnabled && serverlessMode
      ? (() => {
          const tier = getServerlessProjectTier(evaluatedConfig, extraCliOptions);
          return tier
            ? resolveExistingConfig(configDir, `serverless.${serverlessMode}.${tier}.yml`)
            : undefined;
        })()
      : undefined;

  const configFiles = pricingTierFile ? [...withSecurityTier, pricingTierFile] : withSecurityTier;
  return { configFiles, userConfigFiles };
};

/** Reads kibana.keystore failing closed immediately if password-protected so stdin is never prompted. */
export const readKeystoreFailClosed = async (
  keystorePath: string
): Promise<
  | { readonly ok: true; readonly config: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string; readonly detail: string }
> => {
  const keystore = new Keystore(keystorePath);
  if (!keystore.exists()) {
    return { ok: true, config: {} };
  }

  if (keystore.hasPassword()) {
    return {
      ok: false,
      reason: 'password_protected_keystore',
      detail: 'Password-protected kibana.keystore requires full Kibana CLI',
    };
  }

  await keystore.load();
  const data: Record<string, unknown> = {};
  Object.keys(keystore.data).forEach((key) => {
    saferLodashSet(data, key, keystore.data[key]);
  });
  return { ok: true, config: data };
};

const applyNamedServeFlags = (
  baseConfig: Record<string, unknown>,
  flags: ParsedPreflightArgv['flags']
): Record<string, unknown> => {
  const next = deepClonePlain(baseConfig);
  if (flags.elasticsearch) {
    saferLodashSet(next, 'elasticsearch.hosts', flags.elasticsearch.split(','));
  }
  if (flags.port !== undefined) {
    saferLodashSet(next, 'server.port', flags.port);
  }
  if (flags.host) {
    saferLodashSet(next, 'server.host', flags.host);
  }
  if (flags.silent) {
    saferLodashSet(next, 'logging.root.level', 'off');
  }
  if (flags.verbose) {
    saferLodashSet(next, 'logging.root.level', 'all');
  }
  return next;
};

/** Loads compiled config stack, CLI overrides, raw user OTLP config, and keystore in serve.js precedence order. */
export const loadPreflightConfigs = async (
  parsedArgv: ParsedPreflightArgv,
  options: PreflightPathOptions = {}
): Promise<LoadPreflightConfigResult> => {
  const env = options.env ?? process.env;
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const configDir = options.configDir ?? resolveConfigDirectory(repoRoot, env);
  const dataPath = options.dataDir ?? resolveDataDirectory(repoRoot);
  const keystorePath = options.keystorePath ?? resolveKeystorePath(configDir, dataPath);

  try {
    const { configFiles, userConfigFiles } = compilePreflightConfigStack({
      configOverrides: parsedArgv.flags.config,
      serverless: parsedArgv.flags.serverless,
      extraCliOptions: parsedArgv.extraCliOptions,
      repoRoot,
      configDir,
      env,
    });

    const keystoreResult = await readKeystoreFailClosed(keystorePath);
    if (!keystoreResult.ok) {
      return keystoreResult;
    }

    const rawStackConfig = readYamlConfigFiles(configFiles, env);
    const withNamedFlags = applyNamedServeFlags(rawStackConfig, parsedArgv.flags);
    const withExtraCli = mergeWithReplaceArrays(withNamedFlags, parsedArgv.extraCliOptions);
    const finalConfig = mergeKeystoreLast(withExtraCli, keystoreResult.config);

    const rawUserOnly = readYamlConfigFiles(userConfigFiles, env);
    const userRawConfig = mergeWithReplaceArrays(rawUserOnly, parsedArgv.extraCliOptions);

    return {
      ok: true,
      loaded: {
        config: finalConfig,
        userRawConfig,
        configFiles,
        dataPath,
      },
    };
  } catch (error) {
    return {
      ok: false,
      reason: 'config_load_error',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};
