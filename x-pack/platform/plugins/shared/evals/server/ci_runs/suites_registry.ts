/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';
import path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { Logger } from '@kbn/logging';
import { z, lazySchema } from '@kbn/zod/v4';
import type { CiSuite } from '../../common/ci_runs/ci_runs';
import { fetchWithTimeout, type FetchImpl } from './fetch_with_timeout';

const SUITES_FILE_PATH = '.buildkite/pipelines/evals/evals.suites.json';
const GITHUB_RAW_URL = 'https://raw.githubusercontent.com/elastic/kibana';
const CACHE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;

const suitesFileSchema = lazySchema(() =>
  z.object({
    suites: z.array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        tags: z.array(z.string()).optional(),
        defaultModelGroups: z.array(z.string()).optional(),
        weeklyEisModelGroups: z.array(z.string()).optional(),
        defaultJudge: z.string().optional(),
        shards: z.array(z.object({ id: z.string(), judge: z.string().optional() })).optional(),
      })
    ),
  })
);

export const parseSuitesFile = (raw: unknown): CiSuite[] =>
  suitesFileSchema
    .parse(raw)
    .suites.map(
      ({
        id,
        name,
        description,
        tags,
        defaultModelGroups,
        weeklyEisModelGroups,
        defaultJudge,
        shards,
      }) => ({
        id,
        name: name ?? id,
        ...(description ? { description } : {}),
        tags: tags ?? [],
        default_model_groups: defaultModelGroups ?? [],
        weekly_model_groups: weeklyEisModelGroups ?? [],
        ...(defaultJudge ? { default_judge: defaultJudge } : {}),
        shard_judges: (shards ?? []).flatMap(({ id: shardId, judge }) =>
          judge ? [{ shard_id: shardId, judge }] : []
        ),
      })
    )
    .sort((a, b) => a.name.localeCompare(b.name));

export interface SuitesRegistry {
  getSuites: (ref: string) => Promise<CiSuite[]>;
}

/**
 * Reads `evals.suites.json` from GitHub at the requested ref, so a PR run sees that PR's
 * suites. A deployed Kibana has no `.buildkite/` folder; in dev mode the local checkout is
 * used when GitHub can't be reached.
 */
export const createSuitesRegistry = ({
  logger,
  isDev,
  fetchImpl = fetch,
  now = Date.now,
}: {
  logger: Logger;
  isDev: boolean;
  fetchImpl?: FetchImpl;
  now?: () => number;
}): SuitesRegistry => {
  const cache = new Map<string, { expiresAt: number; suites: CiSuite[] }>();

  const fetchFromGitHub = async (ref: string): Promise<CiSuite[]> => {
    const url = `${GITHUB_RAW_URL}/${ref
      .split('/')
      .map(encodeURIComponent)
      .join('/')}/${SUITES_FILE_PATH}`;
    const response = await fetchWithTimeout(fetchImpl, url, {}, REQUEST_TIMEOUT_MS);
    if (!response.ok) {
      throw new Error(`GitHub returned ${response.status} for ${SUITES_FILE_PATH} at "${ref}"`);
    }
    return parseSuitesFile(await response.json());
  };

  const readLocal = async (): Promise<CiSuite[]> =>
    parseSuitesFile(JSON.parse(await readFile(path.join(REPO_ROOT, SUITES_FILE_PATH), 'utf8')));

  return {
    getSuites: async (ref) => {
      const cached = cache.get(ref);
      if (cached && cached.expiresAt > now()) {
        return cached.suites;
      }

      let suites: CiSuite[];
      try {
        suites = await fetchFromGitHub(ref);
      } catch (error) {
        if (!isDev) {
          throw error;
        }
        logger.warn(
          `Could not load eval suites from GitHub at "${ref}", using the local checkout: ${error}`
        );
        suites = await readLocal();
      }

      cache.set(ref, { expiresAt: now() + CACHE_TTL_MS, suites });
      return suites;
    },
  };
};
