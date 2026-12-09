/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import path from 'node:path';
import CliTable3 from 'cli-table3';
import dedent from 'dedent';
import { createFailError } from '@kbn/dev-cli-errors';
import type { Command } from '@kbn/dev-cli-runner';
import { getMoonExecutablePath } from '@kbn/moon';
import { REPO_ROOT } from '@kbn/repo-info';
import { findPackageForPath } from '@kbn/repo-packages';
import { SCOUT_UNIFIED_CONFIG_PATH_REGEX } from '@kbn/scout-info';
import {
  testableModules,
  testConfig,
  testConfigs,
  testConfigManifests,
  type ScoutTestableModuleWithConfigs,
} from '@kbn/scout-reporting';
import { ToolingLog } from '@kbn/tooling-log';
import { playwrightCLI } from '../playwright/cli_wrapper';
import type { PlaywrightCLIResult } from '../playwright/cli_wrapper/common';
import { readScoutTestingScope } from '../tests_discovery/testing_scope';

const DEFAULT_MOON_CONCURRENCY = 4;
const MOON_MANIFEST_TASK_NAME = 'scoutManifests';

const manifestUpdateReporter = path.join(
  REPO_ROOT,
  '/src/platform/packages/private/kbn-scout-reporting/src/reporting/playwright/manifest_updater'
);

const normalizeConfigPath = (configPath: string): string =>
  configPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');

const parseConfigPathsFlag = (raw: string | undefined): string[] => {
  if (!raw) {
    return [];
  }
  return [
    ...new Set(
      raw
        .split(',')
        .map(normalizeConfigPath)
        .filter((configPath) => configPath.length > 0)
    ),
  ];
};

const isFilteredMoonLine = (line: string): boolean =>
  (line.includes('WARN') && line.includes('moon_app::queries::touched_files')) ||
  (line.includes('INFO') && line.includes('moon_remote::remote_service'));

/** Runs Playwright list mode with the Scout manifest reporter for a single config. */
export const generateScoutConfigManifest = async (
  configPath: string,
  log?: ToolingLog
): Promise<PlaywrightCLIResult> => {
  const result = await playwrightCLI.test(
    {
      config: configPath,
      reporters: [manifestUpdateReporter],
      list: true,
      project: 'local',
      passWithNoTests: true,
    },
    {},
    log
  );

  if (result.exitCode !== 0) {
    throw createFailError(
      `Failed to discover tests for Scout config at '${configPath}': ` +
        `playwright --list exited with code ${result.exitCode}. ` +
        `This usually means the config has a real error (e.g. a syntax/transpilation error) ` +
        `rather than legitimately zero tests.`
    );
  }

  return result;
};

/** Generates Scout manifests for all configs in a single Moon project and prunes stale project manifests. */
export const generateProjectScoutConfigManifests = async (
  rawConfigPaths: readonly string[],
  projectSourceRoot?: string,
  log?: ToolingLog
): Promise<string[]> => {
  const validConfigPaths = rawConfigPaths
    .map(normalizeConfigPath)
    .filter((configPath) => SCOUT_UNIFIED_CONFIG_PATH_REGEX.test(configPath));

  const expectedManifestPaths = new Set(
    validConfigPaths.map((configPath) => testConfig.fromPath(configPath).manifest.path)
  );

  if (projectSourceRoot) {
    for (const existingManifestPath of testConfigManifests.findPaths(projectSourceRoot)) {
      if (!expectedManifestPaths.has(existingManifestPath)) {
        log?.info(`Removing dangling manifest file at '${existingManifestPath}'`);
        unlinkSync(path.resolve(REPO_ROOT, existingManifestPath));
      }
    }
  }

  if (validConfigPaths.length === 0) {
    return [];
  }

  const updatedConfigPaths: string[] = [];
  const failedConfigPaths: string[] = [];

  for (const configPath of validConfigPaths) {
    log?.info(`Generating manifest for test config at '${configPath}'`);
    try {
      await generateScoutConfigManifest(configPath, log);
      updatedConfigPaths.push(configPath);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      log?.error(`Failed to generate manifest for test config at '${configPath}': ${message}`);
      failedConfigPaths.push(configPath);
    }
  }

  if (failedConfigPaths.length > 0) {
    log?.warning(
      `Retrying manifest generation for ${failedConfigPaths.length} config(s) ` +
        'that failed during the first attempt'
    );
    for (const configPath of failedConfigPaths) {
      await generateScoutConfigManifest(configPath, log);
      updatedConfigPaths.push(configPath);
    }
  }

  return updatedConfigPaths;
};

/** Entry point invoked by `scripts/moon_scout_manifests.js` for each Moon project's `scoutManifests` task. */
export const runMoonScoutManifestsProject = async (
  argv: readonly string[] = process.argv.slice(2),
  projectSourceRoot: string | undefined = process.env.MOON_PROJECT_SOURCE
): Promise<void> => {
  const log = new ToolingLog({ level: 'info', writeTo: process.stdout });
  try {
    await generateProjectScoutConfigManifests(argv, projectSourceRoot, log);
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    log.error(message);
    process.exitCode = 1;
  }
};

export interface ResolveScoutManifestTargetsOptions {
  readonly configPaths?: readonly string[];
  readonly testingScopePath?: string;
  readonly knownConfigPaths?: readonly string[];
}

/** Resolves the Moon `scoutManifests` task targets required for the given config list or testing scope. */
export const resolveScoutManifestMoonTargets = (
  options: ResolveScoutManifestTargetsOptions = {}
): string[] => {
  const { configPaths, testingScopePath, knownConfigPaths } = options;
  const allConfigPaths = knownConfigPaths ?? testConfigs.findPaths();

  const projectIdByConfigPath = new Map<string, string>();
  const allScoutProjectIds = new Set<string>();

  for (const rawPath of allConfigPaths) {
    const normalized = normalizeConfigPath(rawPath);
    const pkg = findPackageForPath(REPO_ROOT, normalized);
    if (pkg) {
      projectIdByConfigPath.set(normalized, pkg.id);
      allScoutProjectIds.add(pkg.id);
    }
  }

  if (configPaths && configPaths.length > 0) {
    const selectedIds = new Set<string>();
    for (const rawPath of configPaths) {
      const projectId = projectIdByConfigPath.get(normalizeConfigPath(rawPath));
      if (projectId) {
        selectedIds.add(projectId);
      }
    }
    return [...selectedIds].sort().map((id) => `${id}:${MOON_MANIFEST_TASK_NAME}`);
  }

  if (!testingScopePath) {
    return [`:${MOON_MANIFEST_TASK_NAME}`];
  }

  const scope = readScoutTestingScope(testingScopePath);
  if (scope.kind === 'full') {
    return [`:${MOON_MANIFEST_TASK_NAME}`];
  }

  if (scope.kind === 'tests-only') {
    const selectedIds = new Set<string>();
    for (const rawPath of scope.affectedConfigs ?? []) {
      const projectId = projectIdByConfigPath.get(normalizeConfigPath(rawPath));
      if (projectId) {
        selectedIds.add(projectId);
      }
    }
    return [...selectedIds].sort().map((id) => `${id}:${MOON_MANIFEST_TASK_NAME}`);
  }

  const selectedIds = scope.affectedModules.filter((id) => allScoutProjectIds.has(id));
  return [...new Set(selectedIds)].sort().map((id) => `${id}:${MOON_MANIFEST_TASK_NAME}`);
};

export interface EnsureScoutConfigManifestsOptions {
  readonly configPaths?: readonly string[];
  readonly testingScopePath?: string;
  readonly force?: boolean;
  readonly removeDangling?: boolean;
  readonly concurrencyLimit?: number;
  readonly reload?: boolean;
  readonly log?: ToolingLog;
}

const runMoonTargets = async (
  targets: readonly string[],
  force: boolean,
  concurrency: number,
  log?: ToolingLog
): Promise<void> => {
  const moonExec = await getMoonExecutablePath();
  const args = [
    'run',
    ...(force ? ['--force'] : []),
    '--concurrency',
    String(concurrency),
    ...targets,
  ];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CI_STATS_DISABLED: 'true',
    ...(force ? { MOON_CACHE: 'off' } : {}),
  };

  log?.info(`Running Moon Scout manifest task(s): ${targets.join(', ')}`);

  const child = spawn(moonExec, args, {
    cwd: REPO_ROOT,
    env,
    stdio: log ? 'pipe' : 'inherit',
  });

  if (log) {
    const forwardStream = (chunk: Buffer, isError: boolean): void => {
      const lines = chunk.toString('utf8').split('\n');
      for (const line of lines) {
        if (!line || isFilteredMoonLine(line)) continue;
        if (isError) {
          log.error(line);
        } else {
          log.write(`${line}\n`);
        }
      }
    };
    child.stdout?.on('data', (chunk: Buffer) => forwardStream(chunk, false));
    child.stderr?.on('data', (chunk: Buffer) => forwardStream(chunk, true));
  }

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', (err) => reject(err));
  });

  if (exitCode !== 0) {
    throw createFailError(
      `Moon Scout manifest generation exited with code ${exitCode} for target(s): ${targets.join(', ')}`
    );
  }
};

/** Ensures Scout manifest files are hydrated from Moon cache or generated via Moon tasks. */
export const ensureScoutConfigManifests = async (
  options: EnsureScoutConfigManifestsOptions = {}
): Promise<string[]> => {
  const {
    configPaths,
    testingScopePath,
    force = false,
    removeDangling = false,
    concurrencyLimit = DEFAULT_MOON_CONCURRENCY,
    reload = true,
    log,
  } = options;

  const knownConfigPaths = testConfigs.findPaths();
  const targets = resolveScoutManifestMoonTargets({
    configPaths,
    testingScopePath,
    knownConfigPaths,
  });

  if (targets.length === 0) {
    log?.info('No Scout projects selected for manifest generation; skipping Moon run.');
    return [];
  }

  const concurrency = concurrencyLimit > 0 ? concurrencyLimit : DEFAULT_MOON_CONCURRENCY;
  await runMoonTargets(targets, force, concurrency, log);

  const isFullWorkspace = targets.length === 1 && targets[0] === `:${MOON_MANIFEST_TASK_NAME}`;
  if (isFullWorkspace && removeDangling) {
    const expectedManifestPaths = new Set(
      knownConfigPaths.map((configPath) => testConfig.fromPath(configPath).manifest.path)
    );
    for (const manifestPath of testConfigManifests.findPaths()) {
      if (!expectedManifestPaths.has(manifestPath)) {
        log?.info(`Removing dangling manifest file at '${manifestPath}'`);
        unlinkSync(path.resolve(REPO_ROOT, manifestPath));
      }
    }
  }

  if (reload) {
    testConfigs.reload();
  }

  return targets;
};

const displaySummary = (modules: ScoutTestableModuleWithConfigs[], log: ToolingLog): void => {
  const pluginTable = new CliTable3({
    head: ['#', 'Name', 'Group', 'Visibility', 'Path', 'Configs', 'Tests', 'Skipped'],
  });
  const packageTable = new CliTable3({
    head: ['#', 'Name', 'Group', 'Visibility', 'Path', 'Configs', 'Tests', 'Skipped'],
  });

  modules.forEach((module) => {
    const targetTable = module.type === 'plugin' ? pluginTable : packageTable;
    targetTable.push([
      targetTable.length + 1,
      module.name,
      module.group,
      module.visibility || '-',
      module.root,
      module.configs.length,
      module.configs.reduce((testCount, config) => testCount + config.manifest.tests.length, 0),
      module.configs.reduce(
        (skippedCount, config) =>
          skippedCount +
          config.manifest.tests.filter((test) => test.expectedStatus === 'skipped').length,
        0
      ),
    ]);
  });

  const panel = new CliTable3();
  panel.push(
    [{ content: 'Scout testable modules summary', hAlign: 'center' }],
    [`Found ${modules.length} modules with Scout configs.`],
    [
      dedent(
        `Plugins
        ${pluginTable.toString()}`
      ),
    ],
    [
      dedent(
        `Packages
        ${packageTable.toString()}`
      ),
    ]
  );

  log.write('\n');
  log.write(panel.toString());
};

export const updateTestConfigManifests: Command<void> = {
  name: 'update-test-config-manifests',
  description:
    'Generates and caches Scout test config manifests via Moon tasks, collecting test metadata ' +
    'from Playwright list mode',
  flags: {
    boolean: ['includingUpToDate', 'noSummary', 'keepDangling'],
    string: ['concurrencyLimit', 'testing-scope', 'configs'],
    default: { concurrencyLimit: String(DEFAULT_MOON_CONCURRENCY) },
    help: `
    --includingUpToDate  (optional)  Bypass Moon cache and regenerate all selected manifests
    --keepDangling       (optional)  Skip removing dangling manifest files on full-workspace runs
    --noSummary          (optional)  Skip displaying testable modules summary
    --concurrencyLimit   (optional)  Maximum Moon task concurrency [default: ${DEFAULT_MOON_CONCURRENCY}]
    --testing-scope      (optional)  Path to a 'testing_scope.json' file to scope manifest generation
    --configs            (optional)  Comma-separated repo-relative Playwright config paths to scope generation
    `,
  },
  run: async ({ flagsReader, log }) => {
    testConfigs.log = log;
    const shouldDisplaySummary = !flagsReader.boolean('noSummary');
    const shouldRemoveDangling = !flagsReader.boolean('keepDangling');
    const concurrencyLimit = flagsReader.requiredNumber('concurrencyLimit');
    const testingScopePath = flagsReader.string('testing-scope');
    const configPaths = parseConfigPathsFlag(flagsReader.string('configs'));

    await ensureScoutConfigManifests({
      configPaths,
      testingScopePath,
      force: flagsReader.boolean('includingUpToDate'),
      removeDangling: shouldRemoveDangling,
      concurrencyLimit,
      reload: true,
      log,
    });

    if (!shouldDisplaySummary) return;
    displaySummary(testableModules.allIncludingConfigs, log);
  },
};
