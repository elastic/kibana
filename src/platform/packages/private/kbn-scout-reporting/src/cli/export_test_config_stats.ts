/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'node:path';
import type { Client as ESClient } from '@elastic/elasticsearch';
import type { Command } from '@kbn/dev-cli-runner';
import { createFailError } from '@kbn/dev-cli-errors';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  SCOUT_REPORTER_ES_API_KEY,
  SCOUT_REPORTER_ES_URL,
  SCOUT_REPORTER_ES_VERIFY_CERTS,
} from '@kbn/scout-info';
import {
  ScoutTestConfigStats,
  ScoutTestConfigStatsDataSchema,
} from '../reporting/stats/test_config';
import { getValidatedESClient } from '../helpers/elasticsearch';

const PIPELINE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** Writes `<outputDir>/<pipeline slug>.json` for every pipeline with Scout runs in the lookback window. */
export const exportTestConfigStatsByPipeline = async (
  es: ESClient,
  options: { lookbackDays: number; outputDir: string; log: ToolingLog }
): Promise<string[]> => {
  const { lookbackDays, outputDir, log } = options;

  if (!ScoutTestConfigStatsDataSchema.shape.lookbackDays.safeParse(lookbackDays).success) {
    throw createFailError(`lookbackDays must be a whole number from 1 to 7, got ${lookbackDays}`);
  }

  const pipelineSlugs = await ScoutTestConfigStats.fetchPipelineSlugs(es, { lookbackDays });
  const validSlugs = pipelineSlugs.filter((slug) => PIPELINE_SLUG_PATTERN.test(slug));
  const invalidSlugs = pipelineSlugs.filter((slug) => !validSlugs.includes(slug));
  if (invalidSlugs.length > 0) {
    log.warning(`Skipping invalid pipeline slugs: ${invalidSlugs.join(', ')}`);
  }

  // Callers mirror the output directory with deletion, so an empty export would wipe published stats
  if (validSlugs.length === 0) {
    throw createFailError(`No pipelines reported Scout runs in the past ${lookbackDays}d`);
  }

  log.info(`Found ${validSlugs.length} pipelines with Scout runs in the past ${lookbackDays}d`);

  for (const pipelineSlug of validSlugs) {
    const stats = await ScoutTestConfigStats.fromElasticsearch(es, {
      configPaths: [],
      lookbackDays,
      buildkite: { pipelineSlug },
      allowPartialResults: false,
      log,
    });

    const outputPath = path.join(outputDir, `${pipelineSlug}.json`);
    log.info(`Writing stats for ${stats.data.configs.length} configs to ${outputPath}`);
    stats.writeToFile(outputPath);
  }

  return validSlugs;
};

export const exportTestConfigStats: Command<void> = {
  name: 'export-test-config-stats',
  description:
    'Fetch test config stats for every pipeline with recent Scout runs and write them to <outputDir>/<pipeline slug>.json',
  flags: {
    string: ['esURL', 'esAPIKey', 'esMaxRetries', 'lookbackDays', 'outputDir'],
    boolean: ['verifyTLSCerts'],
    default: {
      esURL: SCOUT_REPORTER_ES_URL,
      esAPIKey: SCOUT_REPORTER_ES_API_KEY,
      esMaxRetries: '2',
      verifyTLSCerts: SCOUT_REPORTER_ES_VERIFY_CERTS,
      lookbackDays: '7',
    },
    help: `
    --outputDir       (required)  Directory to write the stats files to
    --esURL           (required)  Elasticsearch URL [env: SCOUT_REPORTER_ES_URL]
    --esAPIKey        (required)  Elasticsearch API Key [env: SCOUT_REPORTER_ES_API_KEY]
    --esMaxRetries    (optional)  How many times should Elasticsearch API requests be retried (default: 2)
    --verifyTLSCerts  (optional)  Verify TLS certificates [env: SCOUT_REPORTER_ES_VERIFY_CERTS]
    --lookbackDays    (optional)  How many days to look back when aggregating stats, from 1 to 7 (default: 7)
    `,
  },
  run: async ({ flagsReader, log }) => {
    const esURL = flagsReader.requiredString('esURL');
    const outputDir = flagsReader.requiredPath('outputDir');
    const lookbackDays = flagsReader.requiredNumber('lookbackDays');

    log.info(`Connecting to Elasticsearch at ${esURL}`);
    const es = await getValidatedESClient(
      {
        node: esURL,
        auth: { apiKey: flagsReader.requiredString('esAPIKey') },
        tls: {
          rejectUnauthorized: flagsReader.boolean('verifyTLSCerts'),
        },
        maxRetries: flagsReader.requiredNumber('esMaxRetries'),
      },
      { log, cli: true }
    );

    await exportTestConfigStatsByPipeline(es, { lookbackDays, outputDir, log });

    log.success(`Finished in ${(performance.now() / 1000).toFixed(2)}s`);
  },
};
