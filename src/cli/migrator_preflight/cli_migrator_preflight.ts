/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  resolveEcsServiceVersion,
  runMigratorPreflight,
  writeEcsLog,
  type RunMigratorPreflightResult,
} from '@kbn/migrator-preflight-server';
import { loadPreflightConfigs, type PreflightPathOptions } from './config_loader';
import { parsePreflightArgv } from './parse_argv';

export interface RunMigratorPreflightCliOptions extends PreflightPathOptions {
  readonly cwd?: string;
  readonly manifestPath?: string;
  readonly writeStdout?: (line: string) => void;
  readonly otlpTimeoutMs?: number;
}

const logCliFallback = (
  reason: string,
  detail: string,
  writeStdout?: (line: string) => void
): RunMigratorPreflightResult => {
  writeEcsLog(
    {
      level: 'INFO',
      logger: 'savedobjects-service',
      message: `Migrator preflight falling back to full Kibana (${reason}): ${detail}`,
      serviceVersion: resolveEcsServiceVersion(),
      executionPath: 'fallback',
      fallbackReason: reason,
    },
    writeStdout
  );
  return { ok: false, reason, detail };
};

/** Executes the full CLI argument parsing, config/keystore assembly, and read-only preflight verification pipeline. */
export const runMigratorPreflightCli = async (
  argv: readonly string[],
  options: RunMigratorPreflightCliOptions = {}
): Promise<RunMigratorPreflightResult> => {
  const env = options.env ?? process.env;
  const parsedArgv = parsePreflightArgv(argv, options.cwd);
  if (!parsedArgv.ok) {
    return logCliFallback(parsedArgv.reason, parsedArgv.detail, options.writeStdout);
  }

  const configResult = await loadPreflightConfigs(parsedArgv.parsed, {
    ...options,
    env,
  });
  if (!configResult.ok) {
    return logCliFallback(configResult.reason, configResult.detail, options.writeStdout);
  }

  return runMigratorPreflight({
    config: configResult.loaded.config,
    userRawConfig: configResult.loaded.userRawConfig,
    manifestPath: options.manifestPath ?? env.KBN_MIGRATOR_MANIFEST_PATH,
    env,
    argv,
    dataPath: configResult.loaded.dataPath,
    writeStdout: options.writeStdout,
    otlpTimeoutMs: options.otlpTimeoutMs,
  });
};
