/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawn } from 'child_process';
import type { Command } from '@kbn/dev-cli-runner';
import {
  promptForProfile,
  readConcurrencyFlag,
  readReasoningEffortFlag,
  readSpaceIdsFlag,
  resolveEvalSuite,
  resolveEvaluationConnectorId,
  resolveProfileEnvOverrides,
} from '../run_helpers';
import { formatProfilesSummary, PROFILE_FLAG_NAMES } from '../profiles';
import { isTTY } from '../prompts';
import { buildPlaywrightArgs } from './playwright_args';

const formatEnvPrefix = (overrides: Record<string, string>, redactedKeys: ReadonlySet<string>) =>
  Object.entries(overrides)
    .map(([key, value]) => {
      const isSensitive =
        redactedKeys.has(key) ||
        key.includes('API_KEY') ||
        key.includes('CREDENTIALS') ||
        key.includes('TOKEN') ||
        key === 'TRACING_EXPORTERS';
      return `${key}=${isSensitive ? '[redacted]' : value}`;
    })
    .join(' ');

export const runSuiteCmd: Command<void> = {
  name: 'run',
  description: `
  Run an evaluation suite.

  Examples:
    node scripts/evals run --suite agent-builder --judge bedrock-claude
    node scripts/evals run --suite agent-builder --grep "product documentation"
    node scripts/evals run --suite significant-events --grep-invert "KI query generation"
    node scripts/evals run --suite streams --dry-run
    node scripts/evals run --suite streams --space-ids marketing,sales
    node scripts/evals run --suite agent-builder --concurrency 8
    node scripts/evals run --suite significant-events --model eis-anthropic-claude-4.6-opus --reasoning-effort high
  `,
  flags: {
    string: [
      'suite',
      'config',
      'project',
      'reasoning-effort',
      'evaluation-connector-id',
      'repetitions',
      'concurrency',
      'space-ids',
      'grep',
      'grep-invert',
      'profile',
      ...PROFILE_FLAG_NAMES,
      'trace-es-url',
      'trace-es-api-key',
      'evaluations-kbn-url',
      'evaluations-kbn-api-key',
    ],
    boolean: ['dry-run'],
    alias: { model: 'project', judge: 'evaluation-connector-id' },
    default: { 'dry-run': false },
  },
  run: async ({ log, flagsReader }) => {
    const repoRoot = process.cwd();

    const { suite, resolvedConfigPath } = await resolveEvalSuite(repoRoot, log, flagsReader);

    // Same profile choice as `start`, so the profile's default judge is available here too.
    const profile =
      flagsReader.string('profile') ??
      (isTTY() ? await promptForProfile(repoRoot, log) : undefined);

    const evaluationConnectorId = await resolveEvaluationConnectorId(
      repoRoot,
      log,
      flagsReader,
      suite,
      profile
    );

    const envOverrides: Record<string, string> = {
      EVAL_CONNECTOR_ID: evaluationConnectorId,
    };

    if (suite) {
      envOverrides.EVAL_SUITE_ID = suite.id;
    }

    const { evaluationsKbnProfile, tracingProfile, profileEnvOverrides, suiteScoutEnv } =
      await resolveProfileEnvOverrides({
        repoRoot,
        log,
        flagsReader,
        profile,
        suite,
      });
    Object.assign(envOverrides, profileEnvOverrides, suiteScoutEnv);

    log.info(`Profiles: ${formatProfilesSummary({ evaluationsKbnProfile, tracingProfile })}`);

    const repetitions = flagsReader.string('repetitions');
    if (repetitions) {
      envOverrides.EVAL_REPETITIONS = repetitions;
    }

    const concurrency = readConcurrencyFlag(flagsReader);
    if (concurrency) {
      envOverrides.EVAL_CONCURRENCY = concurrency;
    }

    const reasoningEffort = readReasoningEffortFlag(flagsReader);
    if (reasoningEffort) {
      envOverrides.EVAL_REASONING_EFFORT = reasoningEffort;
    }

    const spaceIds = readSpaceIdsFlag(flagsReader);
    if (spaceIds) {
      envOverrides.EVAL_SPACE_IDS = spaceIds.join(',');
    }

    const traceEsUrl = flagsReader.string('trace-es-url');
    if (traceEsUrl) {
      envOverrides.TRACING_ES_URL = traceEsUrl;
    }

    const traceEsApiKey = flagsReader.string('trace-es-api-key');
    if (traceEsApiKey) {
      envOverrides.TRACING_ES_API_KEY = traceEsApiKey;
    }

    const evaluationsKbnUrl = flagsReader.string('evaluations-kbn-url');
    if (evaluationsKbnUrl) {
      envOverrides.EVAL_KBN_URL = evaluationsKbnUrl;
    }

    const evaluationsKbnApiKey = flagsReader.string('evaluations-kbn-api-key');
    if (evaluationsKbnApiKey) {
      envOverrides.EVAL_KBN_API_KEY = evaluationsKbnApiKey;
    }

    const args = buildPlaywrightArgs({
      configPath: resolvedConfigPath,
      specFiles: flagsReader.getPositionals(),
      project: flagsReader.string('project'),
      grep: flagsReader.string('grep'),
      grepInvert: flagsReader.string('grep-invert'),
    });

    const commandPreview = `${formatEnvPrefix(
      envOverrides,
      new Set(Object.keys(suiteScoutEnv))
    )} node ${args.join(' ')}`.trim();
    log.info(`Running: ${commandPreview}`);

    if (flagsReader.boolean('dry-run')) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const childEnv: Record<string, string> = { ...process.env, ...envOverrides } as Record<
        string,
        string
      >;
      // Kibana exits on unrecognized Node warnings; avoid Playwright NO_COLOR warning.
      delete childEnv.NO_COLOR;
      const child = spawn('node', args, {
        cwd: repoRoot,
        stdio: 'inherit',
        env: childEnv,
      });

      child.on('exit', (code) => {
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(`Playwright exited with code ${code}`));
      });

      child.on('error', reject);
    });
  },
};
