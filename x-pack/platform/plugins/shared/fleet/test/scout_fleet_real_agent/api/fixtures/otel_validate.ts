/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { AGENT_IMAGE } from './real_fleet';

// The keys of an agent policy that the agent passes to its OpenTelemetry collector
const COLLECTOR_CONFIG_KEYS = [
  'receivers',
  'processors',
  'exporters',
  'connectors',
  'extensions',
  'service',
] as const;

/** The OpenTelemetry collector configuration of an agent policy, without the other keys. */
export const getCollectorConfig = (policy: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    COLLECTOR_CONFIG_KEYS.filter((key) => policy[key] !== undefined).map((key) => [
      key,
      policy[key],
    ])
  );

/**
 * Validates an OpenTelemetry collector configuration with `elastic-agent otel validate` of the
 * agent image of the version, which fails on the keys and components the agent does not know.
 * Returns the error of the agent, or `undefined` when the configuration is valid.
 */
export const validateCollectorConfig = async (
  version: string,
  config: Record<string, unknown>
): Promise<string | undefined> => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scout-otel-validate-'));
  try {
    // JSON is valid YAML
    await fs.writeFile(path.join(workDir, 'otel.yml'), JSON.stringify(config));
    const { exitCode, all } = await execa(
      'docker',
      [
        'run',
        '--rm',
        '--entrypoint',
        'elastic-agent',
        '--volume',
        `${workDir}:/config:ro`,
        `${AGENT_IMAGE}:${version}`,
        'otel',
        'validate',
        '--config',
        '/config/otel.yml',
      ],
      { all: true, reject: false }
    );
    return exitCode === 0 ? undefined : all?.trim() || `exit code ${exitCode}`;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
};
