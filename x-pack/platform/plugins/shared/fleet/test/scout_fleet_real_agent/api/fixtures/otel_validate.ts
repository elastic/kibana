/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';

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
  // The configuration is passed on stdin: a mounted file is not readable by the user of the
  // container when its owner on the host is another user. JSON is valid YAML.
  const { exitCode, all } = await execa(
    'docker',
    [
      'run',
      '--rm',
      '--interactive',
      '--entrypoint',
      'elastic-agent',
      `${AGENT_IMAGE}:${version}`,
      'otel',
      'validate',
      '--config',
      '/dev/stdin',
    ],
    { all: true, reject: false, input: JSON.stringify(config) }
  );
  return exitCode === 0 ? undefined : all?.trim() || `exit code ${exitCode}`;
};
