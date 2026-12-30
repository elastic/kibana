/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import type { MockLlmServerOptions } from './server';
import { createMockLlmServer } from './server';

type ContainerConfig = Omit<MockLlmServerOptions, 'log'> &
  Required<Pick<MockLlmServerOptions, 'port' | 'host' | 'apiKey' | 'maxBodyBytes'>>;

// Lower than the library default: the service runs one small instance with many requests in flight.
const DEFAULT_CONTAINER_MAX_BODY_MB = 10;

const readNumber = (
  env: NodeJS.ProcessEnv,
  name: string,
  min: number,
  max: number
): number | undefined => {
  const raw = env[name]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number from ${min} to ${max}, got "${raw}"`);
  }
  return value;
};

/** Settings for the container image, which is configured through the environment only. */
export const readContainerConfig = (env: NodeJS.ProcessEnv): ContainerConfig => {
  const apiKey = env.MOCK_LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('MOCK_LLM_API_KEY must be set: the container is reachable from the internet');
  }
  const p50Ms = readNumber(env, 'MOCK_LLM_LATENCY_P50', 0, 600_000) ?? 0;
  const p95Ms = readNumber(env, 'MOCK_LLM_LATENCY_P95', 0, 600_000) ?? p50Ms;
  if (p95Ms < p50Ms) {
    throw new Error('MOCK_LLM_LATENCY_P95 must be greater than or equal to MOCK_LLM_LATENCY_P50');
  }
  return {
    port: readNumber(env, 'PORT', 1, 65535) ?? 8080,
    host: '0.0.0.0',
    latency: { p50Ms, p95Ms },
    errorRate: readNumber(env, 'MOCK_LLM_ERROR_RATE', 0, 1) ?? 0,
    maxConcurrent: readNumber(env, 'MOCK_LLM_MAX_CONCURRENT', 1, 1_000_000),
    maxBodyBytes:
      (readNumber(env, 'MOCK_LLM_MAX_BODY_MB', 1, 100) ?? DEFAULT_CONTAINER_MAX_BODY_MB) *
      1024 *
      1024,
    seed: readNumber(env, 'MOCK_LLM_SEED', 0, Number.MAX_SAFE_INTEGER),
    apiKey,
  };
};

const startContainer = async (log: ToolingLog, env: NodeJS.ProcessEnv): Promise<void> => {
  const config = readContainerConfig(env);
  const server = await createMockLlmServer({ ...config, log });
  log.success(`Mock LLM server is listening on ${config.host}:${config.port}`);

  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  log.info(`Final stats: ${JSON.stringify(server.stats())}`);
  await server.close();
};

/** Entry point of the container image built by `scripts/build_container.cjs`. */
export const runContainer = (env: NodeJS.ProcessEnv = process.env): Promise<void> => {
  const log = new ToolingLog({ level: 'info', writeTo: process.stdout });
  return startContainer(log, env).catch((error: Error) => {
    log.error(error);
    process.exitCode = 1;
  });
};
