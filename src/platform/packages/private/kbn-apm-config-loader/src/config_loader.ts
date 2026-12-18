/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AgentConfigOptions } from 'elastic-apm-node';
import {
  getConfigurationFilePaths,
  getConfigFromFiles,
  applyConfigOverrides,
  isServerlessArgv,
} from './utils';
import { ApmConfiguration } from './config';

let apmConfig: ApmConfiguration | undefined;
let browserTracingConfig: { value: BrowserTracingConfiguration | undefined } | undefined;

/**
 * Load the APM configuration.
 *
 * @param argv the `process.argv` arguments
 * @param rootDir The root directory of kibana (where the sources and the `package.json` file are)
 * @param isDistributable true for production builds, false otherwise
 */
export const loadConfiguration = (
  argv: string[],
  rootDir: string,
  isDistributable: boolean
): ApmConfiguration => {
  const configPaths = getConfigurationFilePaths(argv);
  const rawConfiguration = isServerlessArgv(argv)
    ? getConfigFromFiles(configPaths, { expandEnvVars: false })
    : getConfigFromFiles(configPaths);
  applyConfigOverrides(rawConfiguration, argv);

  apmConfig = new ApmConfiguration(rootDir, rawConfiguration, isDistributable);
  browserTracingConfig = undefined;
  return apmConfig;
};

export interface BrowserTracingConfiguration {
  url: string;
  headers?: Record<string, string>;
}

/**
 * Returns the EDOT Browser config to inject into the frontend, or `undefined`
 * when browser tracing is disabled or has no endpoint.
 */
export const getBrowserTracingConfiguration = (): BrowserTracingConfiguration | undefined => {
  if (!apmConfig) {
    return undefined;
  }
  // Called on every page render, so resolve (and validate) the telemetry config once.
  if (!browserTracingConfig) {
    const { enabled, tracing } = apmConfig.getTelemetryConfig();
    const { enabled: browserEnabled, url, headers } = tracing.browser ?? {};
    browserTracingConfig = {
      value: enabled && browserEnabled && url ? { url, headers } : undefined,
    };
  }
  return browserTracingConfig.value;
};

export const getConfiguration = (serviceName: string): AgentConfigOptions | undefined => {
  // integration test runner starts a kibana server that import the module without initializing APM.
  // so we need to check initialization of the config.
  // note that we can't just load the configuration during this module's import
  // because jest IT are ran with `--config path-to-jest-config.js` which conflicts with the CLI's `config` arg
  // causing the config loader to try to load the jest js config as yaml and throws.
  if (apmConfig) {
    return apmConfig.getConfig(serviceName);
  }
  return undefined;
};

/**
 * Returns the Kibana instance name (`server.name`), or `undefined` if the configuration hasn't been loaded.
 */
export const getKibanaName = (): string | undefined => apmConfig?.getKibanaName();
