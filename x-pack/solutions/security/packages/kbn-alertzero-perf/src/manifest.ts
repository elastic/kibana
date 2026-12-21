/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdir, readFile, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { z, lazySchema } from '@kbn/zod';

export const LLM_MODES = ['mock', 'eis'] as const;
export type LlmMode = (typeof LLM_MODES)[number];

/** How Kibana reaches the mock: an Elasticsearch inference endpoint, or a `.gen-ai` connector. */
export const MOCK_ROUTES = ['inference', 'connector'] as const;
export type MockRoute = (typeof MOCK_ROUTES)[number];

/**
 * Everything a later `collect` or `down` needs to find the run again. It holds no secrets:
 * credentials for a cloud project are reset again when needed, and credentials for an existing
 * target come from the environment, so the file can be a CI artifact.
 */
export const runManifestSchema = lazySchema(() =>
  z.object({
    runId: z.string().min(1),
    createdAt: z.string(),
    project: z.discriminatedUnion('kind', [
      /** A project the runner created and deletes in `down`. */
      z.object({
        kind: z.literal('cloud'),
        id: z.string().min(1),
        name: z.string().min(1),
        region: z.string().min(1),
        kibanaUrl: z.string().url(),
        esUrl: z.string().url(),
        kibanaImage: z.string().optional(),
      }),
      /** A stack the runner did not create, such as a local one; `down` leaves it running. */
      z.object({
        kind: z.literal('existing'),
        kibanaUrl: z.string().url(),
        esUrl: z.string().url(),
      }),
    ]),
    llm: z.object({
      mode: z.enum(LLM_MODES),
      mockRoute: z.enum(MOCK_ROUTES).optional(),
      connectorId: z.string().optional(),
      inferenceEndpointId: z.string().optional(),
      /** The Cloud Run mock `up` deploys for this run; recorded before the deploy starts. */
      mockService: z
        .object({
          name: z.string().min(1),
          gcpProject: z.string().min(1),
          region: z.string().min(1),
          image: z.string().min(1),
          apiKeySecretVersion: z.string().min(1),
          latencyP50Ms: z.number().nonnegative(),
          latencyP95Ms: z.number().nonnegative(),
          seed: z.number().int().nonnegative().optional(),
          url: z.string().url().optional(),
        })
        .optional(),
    }),
    load: z
      .object({
        startedAt: z.string(),
        triggersPerSecond: z.number().positive(),
        finishWithin: z.string(),
        apiKeySecret: z.string().min(1),
        obcRemote: z.string().min(1),
        /** Absent when `obc execute` failed after the key's secret version was added. */
        executionId: z.string().min(1).optional(),
      })
      .optional(),
    workers: z.array(z.string()),
    /** Git SHA of the runner used for this run; stamped into collect rows. */
    runnerCommit: z.string().optional(),
    collectedAt: z.string().optional(),
    /** Teardown steps that succeeded, so a repeated `down` retries only the rest. */
    tornDown: z.array(z.string()).optional(),
    deletedAt: z.string().optional(),
  })
);

export type RunManifest = z.infer<typeof runManifestSchema>;

export const getManifestPath = (stateDir: string, runId: string): string =>
  join(stateDir, runId, 'manifest.json');

export const writeManifest = async (stateDir: string, manifest: RunManifest): Promise<string> => {
  const path = getManifestPath(stateDir, manifest.runId);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(runManifestSchema.parse(manifest), null, 2)}\n`);
  return path;
};

export const readManifest = async (stateDir: string, runId: string): Promise<RunManifest> => {
  const raw = await readFile(getManifestPath(stateDir, runId), 'utf8');
  return runManifestSchema.parse(JSON.parse(raw));
};

const RUN_ID = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;

/** Run ids are path segments, project names and the start of the mock's Cloud Run service name. */
export const isRunId = (value: string): boolean => RUN_ID.test(value);

/** Run ids double as project names, so they stay short and DNS-safe. */
export const createRunId = (now: Date = new Date()): string => {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\..+$/, '')
    .replace('T', '-')
    .toLowerCase();
  return `az-perf-${stamp}`;
};
