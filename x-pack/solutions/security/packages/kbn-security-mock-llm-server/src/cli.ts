/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { run } from '@kbn/dev-cli-runner';
import { createFlagError } from '@kbn/dev-cli-errors';

import { createMockLlmServer } from './server';

const DEFAULT_PORT = 8090;

const readNumber = (value: number | undefined, flag: string, min: number, max: number) => {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isFinite(value) || value < min || value > max) {
    throw createFlagError(`--${flag} must be a number from ${min} to ${max}, got ${value}`);
  }
  return value;
};

export const runCli = () =>
  run(
    async ({ log, flagsReader }) => {
      const port = readNumber(flagsReader.number('port'), 'port', 0, 65535) ?? DEFAULT_PORT;
      const host = flagsReader.string('host') ?? '127.0.0.1';
      const p50Ms = readNumber(flagsReader.number('latency-p50'), 'latency-p50', 0, 600_000) ?? 0;
      const p95Ms =
        readNumber(flagsReader.number('latency-p95'), 'latency-p95', 0, 600_000) ?? p50Ms;
      const errorRate = readNumber(flagsReader.number('error-rate'), 'error-rate', 0, 1) ?? 0;
      const maxConcurrent = readNumber(
        flagsReader.number('max-concurrent'),
        'max-concurrent',
        1,
        100_000
      );
      const maxBodyMb = readNumber(flagsReader.number('max-body-mb'), 'max-body-mb', 1, 100);
      const seed = flagsReader.number('seed');
      const apiKey = flagsReader.string('api-key') ?? process.env.MOCK_LLM_API_KEY;

      if (p95Ms < p50Ms) {
        throw createFlagError('--latency-p95 must be greater than or equal to --latency-p50');
      }

      const server = await createMockLlmServer({
        port,
        host,
        latency: { p50Ms, p95Ms },
        errorRate,
        maxConcurrent,
        maxBodyBytes: maxBodyMb === undefined ? undefined : maxBodyMb * 1024 * 1024,
        apiKey,
        seed,
        log,
      });

      log.success(`Mock LLM server is running at ${server.url}`);
      log.info(
        [
          `Chat completions: POST ${server.url}/v1/chat/completions`,
          `Stats:            GET  ${server.url}/_mock/stats`,
          `Latency:          p50 ${p50Ms}ms, p95 ${p95Ms}ms`,
          `Error rate:       ${errorRate}`,
          `Max concurrent:   ${maxConcurrent ?? 'unlimited'}`,
          `API key:          ${apiKey ? 'required' : 'not required'}`,
        ].join('\n')
      );

      await new Promise<void>((resolve) => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
      });

      log.info(`Final stats: ${JSON.stringify(server.stats(), null, 2)}`);
      await server.close();
    },
    {
      description:
        'Starts an OpenAI-compatible mock LLM server for performance and load tests of AI features.',
      flags: {
        string: [
          'port',
          'host',
          'latency-p50',
          'latency-p95',
          'error-rate',
          'max-concurrent',
          'max-body-mb',
          'api-key',
          'seed',
        ],
        help: `
          --port             Port to listen on (default ${DEFAULT_PORT}, 0 picks a free port)
          --host             Host to bind to (default 127.0.0.1, use 0.0.0.0 to accept remote traffic)
          --latency-p50      Median response time in milliseconds (default 0)
          --latency-p95      95th percentile response time in milliseconds (default: same as p50)
          --error-rate       Share of requests, from 0 to 1, answered with a 429 or 500 (default 0)
          --max-concurrent   Answer requests above this many in flight with a 429 (default unlimited)
          --max-body-mb      Answer request bodies larger than this many MB with a 413 (default 50)
          --api-key          Require this API key (default: MOCK_LLM_API_KEY, or no key)
          --seed             Seed for repeatable answers and delays
        `,
      },
    }
  );
