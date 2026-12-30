/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createFailError } from '@kbn/dev-cli-errors';
import type { ProcRunner } from '@kbn/dev-proc-runner';
import { withProcRunner } from '@kbn/dev-proc-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import { ScoutTestTarget } from '@kbn/scout-info';
import type { ToolingLog } from '@kbn/tooling-log';
import Fs from 'fs';
import Path from 'path';
import { silence } from '../common';
import { validatePlaywrightConfig } from '../playwright/runner/config_validator';
import { getPlaywrightGrepTag, withKibanaSwcRegister } from '../playwright/utils';
import {
  preCreateSecurityIndexesViaSamlAuth,
  runElasticsearch,
  runKibanaServer,
  shouldPreCreateSecurityIndexes,
} from '../servers';
import { getConfigRootDir, loadServersConfig } from '../servers/configs';
import { getExtraKbnOpts } from '../servers/run_kibana_server';
import { registerServerShutdown } from '../servers/server_shutdown';
import { ensureReleasedKibana, getReleasedEsUrlTemplate } from './base_build';
import {
  UPGRADE_BASE_SERVER_CONFIG_SET,
  UPGRADE_PHASE_ENV,
  UPGRADE_PHASE_SPEC_FILES,
  UPGRADE_RUN_DIR_ENV,
  UPGRADE_TARGET_SERVER_CONFIG_SET,
  type UpgradePhase,
} from './constants';
import type { RunUpgradeTestsOptions } from './flags';
import { summarizeUpgradeRun, type UpgradeScenarioSummary } from './run_files';
import { assertUpgradeHappened, readStackIdentity, type StackIdentity } from './stack_identity';

const TEST_TARGET = new ScoutTestTarget('local', 'stateful', 'classic');
// A config path that only serves to resolve a server config set by its name.
const CONFIG_SET_LOOKUP_PATH = 'default/scout/api/playwright.config.ts';

interface RunningStack {
  identity: StackIdentity;
  stop: () => Promise<void>;
}

interface StartStackOptions {
  procs: ProcRunner;
  log: ToolingLog;
  serverConfigSet: string;
  esDataPath: string;
  kibanaInstallDir: string | undefined;
}

const startStack = async ({
  procs,
  log,
  serverConfigSet,
  esDataPath,
  kibanaInstallDir,
}: StartStackOptions): Promise<RunningStack> => {
  const config = await loadServersConfig(
    TEST_TARGET,
    log,
    getConfigRootDir(CONFIG_SET_LOOKUP_PATH, TEST_TARGET, serverConfigSet)
  );

  // The data lives outside the Elasticsearch install, which is removed on every stop.
  const shutdownEs = await runElasticsearch({
    config,
    log,
    dataPath: esDataPath,
    gracefulShutdown: true,
  });

  // Stops both servers when the run is interrupted.
  const removeShutdownHook = registerServerShutdown(procs, shutdownEs);

  const stop = async (): Promise<void> => {
    removeShutdownHook();
    try {
      await procs.stop('kibana');
    } finally {
      await shutdownEs();
    }
  };

  try {
    await runKibanaServer({
      procs,
      config,
      installDir: kibanaInstallDir,
      extraKbnOpts: getExtraKbnOpts(kibanaInstallDir, false),
    });
    await silence(log, 5000);

    if (shouldPreCreateSecurityIndexes(config)) {
      await preCreateSecurityIndexesViaSamlAuth(config, log);
    }

    return { identity: await readStackIdentity(config.getScoutTestConfig()), stop };
  } catch (error) {
    await stop();
    throw error;
  }
};

interface RunPhaseOptions {
  procs: ProcRunner;
  log: ToolingLog;
  phase: UpgradePhase;
  configPaths: string[];
  runDir: string;
}

/** Runs one phase of every config, one config after the other. Returns the configs whose run failed. */
const runPhase = async ({
  procs,
  log,
  phase,
  configPaths,
  runDir,
}: RunPhaseOptions): Promise<string[]> => {
  const failedConfigs: string[] = [];
  const specFilePattern = `${UPGRADE_PHASE_SPEC_FILES[phase].replace(/\./g, '\\.')}$`;

  for (const [index, configPath] of configPaths.entries()) {
    log.info(`[upgrade] ${phase}: ${configPath}`);
    try {
      await procs.run(`playwright-${phase}-${index}`, {
        cmd: Path.resolve(REPO_ROOT, 'node_modules/.bin/playwright'),
        args: [
          'test',
          specFilePattern,
          `--config=${configPath}`,
          `--grep=${getPlaywrightGrepTag(TEST_TARGET)}`,
          '--project=local',
          '--workers=1',
          // A retry of prepare would run against state that the first attempt already changed.
          // The flag also wins over a `retries` value set in the config itself.
          ...(phase === 'prepare' ? ['--retries=0'] : []),
        ],
        cwd: REPO_ROOT,
        env: withKibanaSwcRegister({
          ...process.env,
          [UPGRADE_PHASE_ENV]: phase,
          [UPGRADE_RUN_DIR_ENV]: runDir,
          SCOUT_TARGET_LOCATION: TEST_TARGET.location,
          SCOUT_TARGET_ARCH: TEST_TARGET.arch,
          SCOUT_TARGET_DOMAIN: TEST_TARGET.domain,
        }),
        wait: true,
      });
    } catch (error) {
      log.error(`[upgrade] ${phase} failed for ${configPath}: ${String(error)}`);
      failedConfigs.push(configPath);
    }
  }

  return failedConfigs;
};

const logSummary = (log: ToolingLog, summary: UpgradeScenarioSummary[]): void => {
  log.info('[upgrade] result per scenario:');
  for (const { scenario, dir, outcome } of summary) {
    log.info(`  ${outcome === 'passed' ? '✓' : '✗'} ${outcome} | ${scenario} | ${dir}`);
  }
};

/**
 * Takes upgrade scenarios from the start version to the current one: starts the released start
 * version, runs every prepare, restarts on the same data with the new version and runs every verify.
 */
export const runUpgradeTests = async (
  log: ToolingLog,
  options: RunUpgradeTestsOptions
): Promise<void> => {
  const { configPaths, baseVersion, runDir } = options;

  for (const configPath of configPaths) {
    await validatePlaywrightConfig(Path.resolve(REPO_ROOT, configPath));
  }

  Fs.rmSync(runDir, { recursive: true, force: true });
  const esDataPath = Path.join(runDir, 'es_data');
  Fs.mkdirSync(esDataPath, { recursive: true });

  const baseKibanaInstallDir =
    options.baseKibanaInstallDir ?? (await ensureReleasedKibana(log, baseVersion));

  await withProcRunner(log, async (procs) => {
    // kbn-es reads both variables when it installs Elasticsearch.
    process.env.TEST_ES_BRANCH = baseVersion;
    process.env.KBN_ES_SNAPSHOT_URL = getReleasedEsUrlTemplate(baseVersion);

    log.info(`[upgrade] starting the ${baseVersion} stack`);
    const baseStack = await startStack({
      procs,
      log,
      serverConfigSet: UPGRADE_BASE_SERVER_CONFIG_SET,
      esDataPath,
      kibanaInstallDir: baseKibanaInstallDir,
    });

    let failedPrepareConfigs: string[];
    try {
      if (baseStack.identity.kibanaVersion !== baseVersion) {
        throw createFailError(
          `Expected Kibana ${baseVersion} as the start version but ${baseKibanaInstallDir} is ${baseStack.identity.kibanaVersion}`
        );
      }
      failedPrepareConfigs = await runPhase({ procs, log, phase: 'prepare', configPaths, runDir });
    } finally {
      log.info(`[upgrade] stopping the ${baseVersion} stack, the Elasticsearch data stays`);
      await baseStack.stop();
    }

    delete process.env.TEST_ES_BRANCH;
    delete process.env.KBN_ES_SNAPSHOT_URL;

    log.info('[upgrade] starting the new version on the same data');
    const targetStack = await startStack({
      procs,
      log,
      serverConfigSet: UPGRADE_TARGET_SERVER_CONFIG_SET,
      esDataPath,
      kibanaInstallDir: options.kibanaInstallDir,
    });

    let failedVerifyConfigs: string[];
    try {
      assertUpgradeHappened(baseStack.identity, targetStack.identity);
      log.info(
        `[upgrade] upgraded from ${baseStack.identity.kibanaVersion} to ${targetStack.identity.kibanaVersion} on cluster ${targetStack.identity.esClusterUuid}`
      );
      failedVerifyConfigs = await runPhase({ procs, log, phase: 'verify', configPaths, runDir });
    } finally {
      await targetStack.stop();
    }

    const summary = summarizeUpgradeRun(runDir);
    logSummary(log, summary);

    const notPassed = summary.filter(({ outcome }) => outcome !== 'passed');
    const failedConfigs = [...new Set([...failedPrepareConfigs, ...failedVerifyConfigs])];
    if (summary.length === 0) {
      throw createFailError('No upgrade scenario ran');
    }
    if (notPassed.length > 0 || failedConfigs.length > 0) {
      throw createFailError(
        `Upgrade run failed: ${notPassed.length} of ${summary.length} scenario(s) did not pass` +
          (failedConfigs.length > 0 ? `, failing config(s): ${failedConfigs.join(', ')}` : '')
      );
    }

    log.success(`[upgrade] all ${summary.length} scenario(s) passed`);
  });
};
