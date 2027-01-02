/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import inquirer from 'inquirer';
import { createFlagError } from '@kbn/dev-cli-errors';
import type { FlagOptions, FlagsReader } from '@kbn/dev-cli-runner';
import type { ToolingLog } from '@kbn/tooling-log';
import { resolveEvalSuites, type EvalSuiteDefinition } from './suites';
import {
  promptForSuite,
  promptForConnector,
  promptForProject,
  isTTY,
  getAllAvailableConnectors,
} from './prompts';
import {
  isDevVaultProfile,
  resolveVaultConfigPath,
  defaultExportProfile,
  envFromDatasetsProfile,
  envFromExportProfile,
  loadVaultConfig,
  readSuiteSecretFromDevVault,
  stripTrailingSlash,
  probeHttp,
  isExportProfileImplicitLocal,
  PROFILE_FLAG_NAMES,
  readEvaluationsKbnProfile,
  readTracingProfile,
  resolveDefaultJudgeConnectorId,
  warnOnDeprecatedProfileFlags,
} from './profiles';
import { runScoutHook } from './scout_hook';
import { resolveScoutTarget, type ScoutTarget } from './scout_target';
import { readCachedEisConnectors } from './eis_connectors_cache';
import { ensureLlmGatewayConnectors, isLlmGatewayConnectorId } from './llm_gateway';
import { validateSuiteVaultConfig } from '../../scripts/vault/manage_secrets';
import { parseSpaceIds } from '../utils/space_ids';
import { getConcurrencyFromEnv, parseConcurrency } from '../utils/concurrency';
import { getReasoningEffortFromEnv, parseReasoningEffort } from '../utils/reasoning_effort';
import {
  runConfigInit,
  runConnectorSetup,
  ensureVaultAuth,
  ensureLocalConfig,
} from './commands/init';

const shellQuote = (value: string): string => {
  if (!value.includes("'")) {
    return `'${value}'`;
  }
  const escaped = value.replace(/(["\\$`])/g, '\\$1');
  return `"${escaped}"`;
};

export const formatEvalCliCommand = (args: string[]): string =>
  ['node', 'scripts/evals', ...args.map((a) => (a.includes(' ') ? shellQuote(a) : a))].join(' ');

/** Finds a suite by id, refreshing discovery once before failing with the available ids. */
export const ensureSuite = (suiteId: string, repoRoot: string, log: ToolingLog) => {
  const suites = resolveEvalSuites(repoRoot, log);
  const match = suites.find((suite) => suite.id === suiteId);
  if (match) return match;

  log.info(`Suite "${suiteId}" not found in metadata; refreshing discovery...`);
  const refreshed = resolveEvalSuites(repoRoot, log, { refresh: true });
  const refreshedMatch = refreshed.find((suite) => suite.id === suiteId);
  if (refreshedMatch) return refreshedMatch;

  const available = refreshed.map((suite) => suite.id).join(', ');
  throw createFlagError(
    `Unknown suite "${suiteId}". Available suites: ${available || 'none found'}`
  );
};

/** Interactive profile choice (local / golden cluster / custom), used when `--profile` is omitted. */
export const promptForProfile = async (repoRoot: string, log: ToolingLog): Promise<string> => {
  type InfraChoice = 'local' | 'golden-cluster' | 'custom';
  const { choice } = await inquirer.prompt<{ choice: InfraChoice }>({
    type: 'list',
    name: 'choice',
    message: 'How do you want to run evals and export results and traces?',
    choices: [
      { name: 'Local (localhost ES/Kibana)', value: 'local' },
      {
        name: 'Golden cluster (uses Vault -- no config file needed)',
        value: 'golden-cluster',
      },
      { name: 'Custom (create a config file with your own URLs)', value: 'custom' },
    ],
  });

  if (choice === 'local') {
    await ensureLocalConfig(repoRoot, log);
    return 'local';
  }
  if (choice === 'golden-cluster') {
    await ensureVaultAuth(log);
    return 'dev-vault';
  }
  const { customProfile } = await inquirer.prompt<{ customProfile: string }>({
    type: 'input',
    name: 'customProfile',
    message: 'Config profile name (creates config.<name>.json, or empty for config.json):',
    default: '',
  });
  const resolvedProfile = customProfile.trim() || 'default';
  await runConfigInit(repoRoot, log, { profile: resolvedProfile });
  return resolvedProfile;
};

export const ensureEvalInit = async (
  repoRoot: string,
  log: ToolingLog,
  flagsReader: FlagsReader
): Promise<string | undefined> => {
  let profile = flagsReader.string('profile') ?? undefined;

  if (!flagsReader.boolean('skip-init')) {
    if (!profile) {
      if (!isTTY()) {
        throw createFlagError(
          '--profile is required in non-interactive mode (e.g. --profile dev-vault, --profile local).'
        );
      }
      profile = await promptForProfile(repoRoot, log);
    } else if (isDevVaultProfile(profile)) {
      await ensureVaultAuth(log);
    } else if (profile === 'local') {
      await ensureLocalConfig(repoRoot, log);
    } else {
      const vaultConfigPath = resolveVaultConfigPath(repoRoot, profile);
      if (!Fs.existsSync(vaultConfigPath)) {
        if (!isTTY()) {
          throw createFlagError(
            `Config not found: ${vaultConfigPath}. Run \`node scripts/evals init config --profile ${profile}\` to create it.`
          );
        }
        log.info(`Config file for profile "${profile}" not found. Running setup wizard...`);
        log.info('');
        await runConfigInit(repoRoot, log, { profile });
      }
    }

    if (getAllAvailableConnectors(repoRoot).length === 0) {
      if (!isTTY()) {
        throw createFlagError(
          'No connectors available. Set KIBANA_TESTING_INFERENCE_ENDPOINTS, or run with a TTY to use the setup wizard.'
        );
      }
    }

    if (isTTY()) {
      await runConnectorSetup(repoRoot, log, profile);
    }
  }

  return profile;
};

export interface EvalSuiteResolution {
  suite?: EvalSuiteDefinition;
  suiteId?: string;
  configPath?: string;
  resolvedConfigPath: string;
}

export const resolveEvalSuite = async (
  repoRoot: string,
  log: ToolingLog,
  flagsReader: FlagsReader
): Promise<EvalSuiteResolution> => {
  let suiteId = flagsReader.string('suite');
  const configPath = flagsReader.string('config');

  if (!suiteId && !configPath) {
    if (isTTY()) {
      const selected = await promptForSuite(repoRoot, log);
      suiteId = selected.id;
    } else {
      throw createFlagError('Missing --suite (or provide --config).');
    }
  }

  if (suiteId && configPath) {
    throw createFlagError('Use either --suite or --config, not both.');
  }

  const suite = suiteId ? ensureSuite(suiteId, repoRoot, log) : undefined;
  const resolvedConfigPath = suite
    ? suite.absoluteConfigPath
    : Path.resolve(repoRoot, configPath as string);

  return {
    suite,
    suiteId,
    configPath,
    resolvedConfigPath,
  };
};

/**
 * The spaces to run in, as `--space-ids` gave them. Validated here so a run
 * that names an impossible space stops before booting a stack for it.
 */
export const readSpaceIdsFlag = (flagsReader: FlagsReader): string[] | undefined => {
  try {
    return parseSpaceIds(flagsReader.string('space-ids'));
  } catch (error) {
    throw createFlagError(error instanceof Error ? error.message : String(error));
  }
};

/** Reads `--concurrency`, failing on a bad flag or `EVAL_CONCURRENCY` before a stack boots. */
export const readConcurrencyFlag = (flagsReader: FlagsReader): string | undefined => {
  try {
    const concurrency = parseConcurrency(flagsReader.string('concurrency'), '--concurrency');
    if (concurrency !== undefined) {
      return String(concurrency);
    }
    // Without the flag, EVAL_CONCURRENCY passes through untouched to the Playwright config.
    getConcurrencyFromEnv();
    return undefined;
  } catch (error) {
    throw createFlagError(error instanceof Error ? error.message : String(error));
  }
};

/** Reads `--reasoning-effort`, failing on a bad flag or `EVAL_REASONING_EFFORT` before a stack boots. */
export const readReasoningEffortFlag = (flagsReader: FlagsReader): string | undefined => {
  try {
    const effort = parseReasoningEffort(
      flagsReader.string('reasoning-effort'),
      '--reasoning-effort'
    );
    if (effort !== undefined) {
      return effort;
    }
    // Without the flag, EVAL_REASONING_EFFORT passes through untouched to the Playwright config.
    getReasoningEffortFromEnv();
    return undefined;
  } catch (error) {
    throw createFlagError(error instanceof Error ? error.message : String(error));
  }
};

export interface ResolvedProfileEnv {
  evaluationsKbnProfile?: string;
  tracingProfile?: string;
  profileEnvOverrides: Record<string, string>;
  /** Output of the suite's `scoutHook`, for both Scout and the Playwright run. */
  suiteScoutEnv: Record<string, string>;
}

export interface ResolveProfileEnvOverridesOptions {
  repoRoot: string;
  log: ToolingLog;
  flagsReader: FlagsReader;
  profile?: string;
  suite?: EvalSuiteDefinition;
  /** The arguments `flagsReader` was parsed from, used to spot deprecated flags. Defaults to the CLI's. */
  argv?: readonly string[];
}

/**
 * The config a `scoutHook` reads: the evaluations-kbn profile only. Suite secrets are credentials, like
 * `evaluationsKbn`, so an auto-selected tracing profile (e.g. `config.local.json`) must not replace them.
 * With `dev-vault`, a suite that declares a `vaultSecret` reads that secret instead of the general
 * config; file profiles keep passing the profile JSON, which holds any suite blocks itself. In CI,
 * `run_suite.sh` has already run the hook and forwards its input, so the CLI doesn't reread Vault.
 */
export const loadScoutHookConfig = (
  repoRoot: string,
  evaluationsKbnProfile: string | undefined,
  suite: Pick<EvalSuiteDefinition, 'vaultSecret'> | undefined
): object => {
  const ciHookConfig = process.env.KBN_EVALS_SCOUT_HOOK_CONFIG_B64;
  if (!evaluationsKbnProfile && ciHookConfig) {
    try {
      return validateSuiteVaultConfig(JSON.parse(Buffer.from(ciHookConfig, 'base64').toString()));
    } catch {
      throw new Error('CI scout-hook config must encode a JSON object');
    }
  }
  if (suite?.vaultSecret && isDevVaultProfile(evaluationsKbnProfile)) {
    return readSuiteSecretFromDevVault(suite.vaultSecret) ?? {};
  }
  return loadVaultConfig(repoRoot, evaluationsKbnProfile) ?? {};
};

export const resolveProfileEnvOverrides = async ({
  repoRoot,
  log,
  flagsReader,
  profile,
  suite,
  argv = process.argv.slice(2),
}: ResolveProfileEnvOverridesOptions): Promise<ResolvedProfileEnv> => {
  warnOnDeprecatedProfileFlags(flagsReader, log, argv);
  const evaluationsKbnProfile = readEvaluationsKbnProfile(flagsReader) ?? profile;
  const tracingProfile =
    readTracingProfile(flagsReader) ?? profile ?? defaultExportProfile(repoRoot);

  const profileEnvOverrides: Record<string, string> = {
    ...envFromDatasetsProfile(repoRoot, evaluationsKbnProfile),
    ...envFromExportProfile(repoRoot, tracingProfile, {
      defaultTracingExporters: tracingProfile === 'local',
    }),
  };

  if (!profile && isExportProfileImplicitLocal(flagsReader, tracingProfile)) {
    const tracingEsUrl = profileEnvOverrides.TRACING_ES_URL;

    const tracingReachable = tracingEsUrl
      ? await probeHttp(stripTrailingSlash(tracingEsUrl))
      : true;

    if (!tracingReachable) {
      log.warning(
        `Tracing profile "local" was auto-selected but TRACING_ES_URL is not reachable (${tracingEsUrl}). ` +
          'Continuing without external trace queries. To require export, pass --tracing-profile local.'
      );
      delete profileEnvOverrides.TRACING_ES_URL;
      delete profileEnvOverrides.TRACING_ES_API_KEY;
    }
  }

  const suiteScoutEnv = suite?.scoutHook
    ? runScoutHook(
        repoRoot,
        suite.scoutHook,
        loadScoutHookConfig(repoRoot, evaluationsKbnProfile, suite)
      )
    : {};

  return { evaluationsKbnProfile, tracingProfile, profileEnvOverrides, suiteScoutEnv };
};

/**
 * Judge connector: `--judge` flag, then `EVAL_CONNECTOR_ID`, then the profile's
 * `evaluationConnectorId` (pre-selected in the picker on a TTY; used as-is otherwise).
 */
export const resolveEvaluationConnectorId = async (
  repoRoot: string,
  log: ToolingLog,
  flagsReader: FlagsReader,
  suite?: EvalSuiteDefinition,
  profile?: string
): Promise<string> => {
  const evaluationConnectorId =
    flagsReader.string('evaluation-connector-id') ??
    (process.env.EVAL_CONNECTOR_ID || undefined) ??
    suite?.defaultJudge;

  if (evaluationConnectorId) {
    return evaluationConnectorId;
  }

  const defaultConnectorId = resolveDefaultJudgeConnectorId(repoRoot, profile);

  if (isTTY()) {
    return promptForConnector(repoRoot, log, undefined, defaultConnectorId);
  }

  if (!defaultConnectorId) {
    throw createFlagError('EVAL_CONNECTOR_ID is required. Set --evaluation-connector-id or env.');
  }

  // Not validated here: the Playwright config resolves the id once connectors are loaded.
  log.info(`Using default judge: ${defaultConnectorId}`);
  return defaultConnectorId;
};

const isEisConnectorId = (id: string): boolean => id.startsWith('eis-');

export interface EvalRunContext {
  evaluationConnectorId: string;
  projects: string[];
  profileEnvOverrides: Record<string, string>;
  suiteScoutEnv: Record<string, string>;
  evaluationsKbnProfile?: string;
  tracingProfile?: string;
  requiresEisCcm: boolean;
}

export interface ResolveEvalRunContextOptions {
  repoRoot: string;
  log: ToolingLog;
  flagsReader: FlagsReader;
  profile?: string;
  suite?: EvalSuiteDefinition;
}

export const resolveEvalRunContext = async ({
  repoRoot,
  log,
  flagsReader,
  profile,
  suite,
}: ResolveEvalRunContextOptions): Promise<EvalRunContext> => {
  const evaluationConnectorId = await resolveEvaluationConnectorId(
    repoRoot,
    log,
    flagsReader,
    suite,
    profile
  );

  let projects: string[] = [];
  const projectFlag = flagsReader.string('project');

  if (projectFlag) {
    projects = projectFlag.split(',').map((p) => p.trim());
  } else {
    const allConnectors = getAllAvailableConnectors(repoRoot);
    if (allConnectors.length > 1 && isTTY()) {
      projects = await promptForProject(repoRoot, log);
    }
  }

  const requiresEisCcm =
    isEisConnectorId(evaluationConnectorId) ||
    (projects.length > 0
      ? projects.some(isEisConnectorId)
      : getAllAvailableConnectors(repoRoot).some((c) => isEisConnectorId(c.id)));

  if (requiresEisCcm && !process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS) {
    const cached = readCachedEisConnectors();
    if (cached) {
      process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS = Buffer.from(JSON.stringify(cached)).toString(
        'base64'
      );
      log.info('EIS connectors loaded from cache (~/.elastic/eis-connectors-cache.json)');
    }
  }

  const requestedGatewayIds = [evaluationConnectorId, ...projects].filter(isLlmGatewayConnectorId);
  if (requestedGatewayIds.length > 0) {
    const availableIds = new Set(getAllAvailableConnectors(repoRoot).map((c) => c.id));
    if (requestedGatewayIds.some((id) => !availableIds.has(id))) {
      await ensureLlmGatewayConnectors(repoRoot, log, profile);
    }
  }

  const { evaluationsKbnProfile, tracingProfile, profileEnvOverrides, suiteScoutEnv } =
    await resolveProfileEnvOverrides({
      repoRoot,
      log,
      flagsReader,
      profile,
      suite,
    });

  return {
    evaluationConnectorId,
    projects,
    profileEnvOverrides,
    suiteScoutEnv,
    evaluationsKbnProfile,
    tracingProfile,
    requiresEisCcm,
  };
};

export const buildEvalRunEnv = ({
  evaluationConnectorId,
  requiresEisCcm,
  skipServer,
  suite,
  profileEnvOverrides,
  suiteScoutEnv,
  flagsReader,
  log,
}: {
  evaluationConnectorId: string;
  requiresEisCcm: boolean;
  skipServer: boolean;
  suite?: EvalSuiteDefinition;
  profileEnvOverrides: Record<string, string>;
  suiteScoutEnv: Record<string, string>;
  flagsReader: FlagsReader;
  log: ToolingLog;
}): Record<string, string> => {
  const envOverrides: Record<string, string> = {
    EVAL_CONNECTOR_ID: evaluationConnectorId,
  };

  if (requiresEisCcm && !skipServer) {
    envOverrides.KBN_EVALS_AWAIT_CCM_CONNECTORS = '1';
  }

  if (suite) {
    envOverrides.EVAL_SUITE_ID = suite.id;
  }

  Object.assign(envOverrides, profileEnvOverrides, suiteScoutEnv);

  if (envOverrides.TRACING_ES_URL) {
    log.info(`Trace evaluators will query: ${envOverrides.TRACING_ES_URL}`);
  }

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

  const evaluationsKbnUrl = flagsReader.string('evaluations-kbn-url');
  if (evaluationsKbnUrl) {
    envOverrides.EVAL_KBN_URL = evaluationsKbnUrl;
  }

  const evaluationsKbnApiKey = flagsReader.string('evaluations-kbn-api-key');
  if (evaluationsKbnApiKey) {
    envOverrides.EVAL_KBN_API_KEY = evaluationsKbnApiKey;
  }

  return envOverrides;
};

export interface BuildEvalRunArgsOptions {
  suiteId?: string;
  configPath?: string;
  evaluationConnectorId: string;
  projects: string[];
  profile?: string;
  flagsReader: FlagsReader;
  skipServer?: boolean;
}

export const buildEvalRunArgs = ({
  suiteId,
  configPath,
  evaluationConnectorId,
  projects,
  profile,
  flagsReader,
  skipServer,
}: BuildEvalRunArgsOptions): string[] => {
  const runArgs: string[] = [];
  if (suiteId) {
    runArgs.push('--suite', suiteId);
  } else if (configPath) {
    runArgs.push('--config', configPath);
  }

  runArgs.push('--judge', evaluationConnectorId);

  if (projects.length > 0) {
    runArgs.push('--model', projects.join(','));
  }

  if (profile) {
    runArgs.push('--profile', profile);
  }
  const passedEvaluationsKbnProfile = readEvaluationsKbnProfile(flagsReader);
  const passedTracingProfile = readTracingProfile(flagsReader);
  if (passedEvaluationsKbnProfile) {
    runArgs.push('--evaluations-kbn-profile', passedEvaluationsKbnProfile);
  }
  if (passedTracingProfile) {
    runArgs.push('--tracing-profile', passedTracingProfile);
  }

  const grep = flagsReader.string('grep');
  if (grep) {
    runArgs.push('--grep', grep);
  }

  const repetitions = flagsReader.string('repetitions');
  if (repetitions) {
    runArgs.push('--repetitions', repetitions);
  }

  const concurrency = readConcurrencyFlag(flagsReader);
  if (concurrency) {
    runArgs.push('--concurrency', concurrency);
  }

  const reasoningEffort = readReasoningEffortFlag(flagsReader);
  if (reasoningEffort) {
    runArgs.push('--reasoning-effort', reasoningEffort);
  }

  const spaceIds = readSpaceIdsFlag(flagsReader);
  if (spaceIds) {
    runArgs.push('--space-ids', spaceIds.join(','));
  }

  for (const flag of ['scout-arch', 'scout-domain']) {
    const value = flagsReader.string(flag);
    if (value) {
      runArgs.push(`--${flag}`, value);
    }
  }

  if (skipServer) {
    runArgs.push('--skip-server');
  }

  return runArgs;
};

/** The Scout arch/domain for a run: `--scout-arch` / `--scout-domain`, else the suite's. */
export const resolveEvalScoutTarget = (
  flagsReader: FlagsReader,
  suite?: EvalSuiteDefinition
): ScoutTarget =>
  resolveScoutTarget(suite, {
    arch: flagsReader.string('scout-arch'),
    domain: flagsReader.string('scout-domain'),
  });

export const evalRunFlags: FlagOptions = {
  string: [
    'suite',
    'config',
    'evaluation-connector-id',
    'project',
    'reasoning-effort',
    'repetitions',
    'concurrency',
    'space-ids',
    'grep',
    'profile',
    ...PROFILE_FLAG_NAMES,
    'evaluations-kbn-url',
    'evaluations-kbn-api-key',
    'scout-arch',
    'scout-domain',
  ],
  boolean: ['skip-server', 'dry-run', 'skip-init'],
  alias: { model: 'project', judge: 'evaluation-connector-id' },
  default: { 'skip-server': false, 'dry-run': false, 'skip-init': false },
};
