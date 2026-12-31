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
import type { ScoutTestConfig } from '../types';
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
import { readKibanaHealth, waitForHealthyStack, type StackHealth } from './stack_health';
import { assertUpgradeHappened, readStackIdentity, type StackIdentity } from './stack_identity';
import {
  formatUpgradeLogFinding,
  getUpgradeLogsDir,
  scanUpgradeLogs,
  watchForKibanaFatal,
} from './upgrade_logs';

const TEST_TARGET = new ScoutTestTarget('local', 'stateful', 'classic');
// A config path that only serves to resolve a server config set by its name.
const CONFIG_SET_LOOKUP_PATH = 'default/scout/api/playwright.config.ts';

// Kibana already reported itself available when a stack counts as started, so this only covers a
// service that turns unhealthy right after.
const HEALTH_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_LOGGED_FINDINGS = 20;

interface RunningStack {
  testConfig: ScoutTestConfig;
  stop: () => Promise<void>;
}

interface StartStackOptions {
  procs: ProcRunner;
  log: ToolingLog;
  serverConfigSet: string;
  esDataPath: string;
  kibanaInstallDir: string | undefined;
  /** Elasticsearch and Kibana write their output to this folder instead of the console. */
  logsDir: string;
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const toRepoPath = (path: string): string => Path.relative(REPO_ROOT, path);

type StartKibanaOptions = Parameters<typeof runKibanaServer>[0] & { logsDir: string };

/** Starts Kibana and fails as soon as its log shows a fatal error. */
const startKibana = async (options: StartKibanaOptions): Promise<void> => {
  const fatalWatch = watchForKibanaFatal(options.logsDir);
  const started = runKibanaServer(options);
  // After a fatal line the start is abandoned. It rejects later, when the stack is stopped.
  started.catch(() => {});

  try {
    const fatalLine = await Promise.race([started.then(() => undefined), fatalWatch.fatalLine]);
    if (fatalLine !== undefined) {
      throw new Error(`Kibana logged a fatal error while starting: ${fatalLine}`);
    }
  } finally {
    fatalWatch.stop();
  }
};

const startStack = async ({
  procs,
  log,
  serverConfigSet,
  esDataPath,
  kibanaInstallDir,
  logsDir,
}: StartStackOptions): Promise<RunningStack> => {
  const config = await loadServersConfig(
    TEST_TARGET,
    log,
    getConfigRootDir(CONFIG_SET_LOOKUP_PATH, TEST_TARGET, serverConfigSet)
  );
  const testConfig = config.getScoutTestConfig();
  Fs.mkdirSync(logsDir, { recursive: true });

  // The data lives outside the Elasticsearch install, which is removed on every stop.
  const shutdownEs = await runElasticsearch({
    config,
    log,
    dataPath: esDataPath,
    gracefulShutdown: true,
    logsDir,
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
    await startKibana({
      procs,
      config,
      installDir: kibanaInstallDir,
      extraKbnOpts: getExtraKbnOpts(kibanaInstallDir, false),
      logsDir,
    });
    await silence(log, 5000);

    if (shouldPreCreateSecurityIndexes(config)) {
      await preCreateSecurityIndexesViaSamlAuth(config, log);
    }

    return { testConfig, stop };
  } catch (error) {
    // A Kibana that runs but did not get available in time can still say which service holds it back.
    const { reachable, problems } = await readKibanaHealth(testConfig);
    await stop();
    throw new Error([getErrorMessage(error), ...(reachable ? problems : [])].join('; '), {
      cause: error,
    });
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

interface UpgradeLogsDirs {
  oldVersion: string;
  newVersion: string;
}

/** Scans the logs of the new version and prints what points at a failed upgrade. */
const logUpgradeLogFindings = (log: ToolingLog, logsDirs: UpgradeLogsDirs): void => {
  const findings = scanUpgradeLogs(logsDirs.newVersion, {
    oldVersionLogsDir: logsDirs.oldVersion,
  });
  if (findings.length === 0) {
    log.info('[upgrade] the logs of the upgrade show no fatal, migration or Elasticsearch error');
    return;
  }

  log.warning(`[upgrade] the logs of the upgrade show ${findings.length} error line(s):`);
  for (const finding of findings.slice(0, MAX_LOGGED_FINDINGS)) {
    log.warning(`  ${formatUpgradeLogFinding(finding)}`);
  }
  if (findings.length > MAX_LOGGED_FINDINGS) {
    log.warning(
      `  and ${findings.length - MAX_LOGGED_FINDINGS} more in ${toRepoPath(logsDirs.newVersion)}`
    );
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

  const logsDirs: UpgradeLogsDirs = {
    oldVersion: getUpgradeLogsDir(runDir, 'old_version'),
    newVersion: getUpgradeLogsDir(runDir, 'new_version'),
  };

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
      logsDir: logsDirs.oldVersion,
    });

    let baseIdentity: StackIdentity;
    let failedPrepareConfigs: string[];
    let healthBeforeUpgrade: StackHealth;
    try {
      baseIdentity = await readStackIdentity(baseStack.testConfig);
      if (baseIdentity.kibanaVersion !== baseVersion) {
        throw createFailError(
          `Expected Kibana ${baseVersion} as the start version but ${baseKibanaInstallDir} is ${baseIdentity.kibanaVersion}`
        );
      }
      failedPrepareConfigs = await runPhase({ procs, log, phase: 'prepare', configPaths, runDir });
      healthBeforeUpgrade = await waitForHealthyStack({
        testConfig: baseStack.testConfig,
        timeoutMs: HEALTH_TIMEOUT_MS,
      });
    } finally {
      log.info(`[upgrade] stopping the ${baseVersion} stack, the Elasticsearch data stays`);
      await baseStack.stop();
    }

    delete process.env.TEST_ES_BRANCH;
    delete process.env.KBN_ES_SNAPSHOT_URL;

    if (!healthBeforeUpgrade.healthy) {
      logSummary(log, summarizeUpgradeRun(runDir));
      throw createFailError(
        `The ${baseVersion} stack is not healthy after prepare, so the upgrade did not start: ${healthBeforeUpgrade.problems.join(
          '; '
        )}. Logs: ${toRepoPath(logsDirs.oldVersion)}`
      );
    }
    log.info(`[upgrade] the ${baseVersion} stack is healthy after prepare`);

    log.info('[upgrade] starting the new version on the same data');
    const upgradeStartedAt = Date.now();
    let targetStack: RunningStack | undefined;
    let upgradeFailure: string | undefined;
    try {
      targetStack = await startStack({
        procs,
        log,
        serverConfigSet: UPGRADE_TARGET_SERVER_CONFIG_SET,
        esDataPath,
        kibanaInstallDir: options.kibanaInstallDir,
        logsDir: logsDirs.newVersion,
      });
    } catch (error) {
      upgradeFailure = `the new version did not start: ${getErrorMessage(error)}`;
    }

    let failedVerifyConfigs: string[] = [];
    if (targetStack) {
      try {
        const healthAfterUpgrade = await waitForHealthyStack({
          testConfig: targetStack.testConfig,
          timeoutMs: HEALTH_TIMEOUT_MS,
        });
        if (healthAfterUpgrade.healthy) {
          // The Kibana version is from the status response that reported healthy, not from a later request.
          const targetIdentity = await readStackIdentity(targetStack.testConfig, {
            kibanaVersion: healthAfterUpgrade.kibanaVersion,
          });
          assertUpgradeHappened(baseIdentity, targetIdentity);
          log.info(
            `[upgrade] upgraded from ${baseIdentity.kibanaVersion} to ${
              targetIdentity.kibanaVersion
            } on cluster ${targetIdentity.esClusterUuid}, healthy after ${Math.round(
              (Date.now() - upgradeStartedAt) / 1000
            )} s`
          );
          // Scanned before verify, so the findings are from the upgrade and not from the tests.
          logUpgradeLogFindings(log, logsDirs);
          failedVerifyConfigs = await runPhase({
            procs,
            log,
            phase: 'verify',
            configPaths,
            runDir,
          });
        } else {
          upgradeFailure = `the stack is not healthy after the upgrade: ${healthAfterUpgrade.problems.join(
            '; '
          )}`;
        }
      } finally {
        await targetStack.stop();
      }
    }

    const logsNote = `Logs: ${toRepoPath(Path.dirname(logsDirs.newVersion))}`;
    if (upgradeFailure !== undefined) {
      log.error(`[upgrade] upgrade failed, no verify ran: ${upgradeFailure}`);
      logUpgradeLogFindings(log, logsDirs);
      logSummary(log, summarizeUpgradeRun(runDir, { upgradeFailed: true }));
      throw createFailError(`Upgrade failed: ${upgradeFailure}. ${logsNote}`);
    }

    const summary = summarizeUpgradeRun(runDir);
    logSummary(log, summary);
    log.info(`[upgrade] ${logsNote}`);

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
