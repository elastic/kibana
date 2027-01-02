/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import Fs from 'fs';
import Path from 'path';
import { UPGRADE_PHASE_SPEC_FILES, type UpgradePhase } from './constants';

/** Values a scenario can hand from prepare to verify. */
export type UpgradeRecordValue = string | number | boolean | null | string[] | number[];
export type UpgradeRecordData = Record<string, UpgradeRecordValue>;

export interface UpgradeScenarioRef {
  /** Unique id, derived from the scenario folder. */
  id: string;
  /** The Kibana space that belongs to this scenario alone. */
  spaceId: string;
  /** The scenario folder, relative to the repository root. */
  dir: string;
}

export type UpgradeTestStatus = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';

export interface UpgradeTestResult {
  scenario: string;
  dir: string;
  phase: UpgradePhase;
  title: string;
  status: UpgradeTestStatus;
}

export type UpgradeScenarioOutcome =
  | 'passed'
  | 'prepare failed'
  | 'upgrade failed'
  | 'verify failed'
  | 'verify did not run';

export interface SummarizeUpgradeRunOptions {
  /** True when the new version did not start or did not get healthy, so no verify ran. */
  upgradeFailed?: boolean;
}

export interface UpgradeScenarioSummary {
  scenario: string;
  dir: string;
  outcome: UpgradeScenarioOutcome;
}

const toPosix = (value: string): string => value.split(Path.sep).join('/');

/** Returns the scenario a spec file belongs to. The id stays the same on every machine and in both phases. */
export const getUpgradeScenario = (specFile: string, repoRoot: string): UpgradeScenarioRef => {
  const dir = toPosix(Path.relative(repoRoot, Path.dirname(specFile)));
  const name = Path.basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  const hash = createHash('sha256').update(dir).digest('hex').slice(0, 6);
  const id = `${name}-${hash}`;

  return { id, spaceId: `upgrade-${id}`, dir };
};

/** Returns the phase a spec file belongs to, by its file name. */
export const getUpgradePhaseOfSpec = (specFile: string): UpgradePhase | undefined => {
  const fileName = Path.basename(specFile);
  if (fileName === UPGRADE_PHASE_SPEC_FILES.prepare) {
    return 'prepare';
  }
  if (fileName === UPGRADE_PHASE_SPEC_FILES.verify) {
    return 'verify';
  }
  return undefined;
};

const getRecordPath = (runDir: string, scenario: string): string =>
  Path.join(runDir, 'records', `${scenario}.json`);

const getResultsDir = (runDir: string, phase: UpgradePhase): string =>
  Path.join(runDir, 'results', phase);

const writeJson = (filePath: string, content: object): void => {
  Fs.mkdirSync(Path.dirname(filePath), { recursive: true });
  Fs.writeFileSync(filePath, JSON.stringify(content, null, 2));
};

/** Merges `data` into the record of a scenario. The record is the only way from prepare to verify. */
export const saveUpgradeRecord = (
  runDir: string,
  scenario: string,
  data: UpgradeRecordData
): void => {
  const recordPath = getRecordPath(runDir, scenario);
  const existing: UpgradeRecordData = Fs.existsSync(recordPath)
    ? JSON.parse(Fs.readFileSync(recordPath, 'utf8'))
    : {};
  writeJson(recordPath, { ...existing, ...data });
};

export const loadUpgradeRecord = <T extends UpgradeRecordData = UpgradeRecordData>(
  runDir: string,
  scenario: string
): T => {
  const recordPath = getRecordPath(runDir, scenario);
  if (!Fs.existsSync(recordPath)) {
    throw new Error(
      `No record found for upgrade scenario '${scenario}'. Its prepare has to call 'upgrade.saveRecord()' before verify can call 'upgrade.loadRecord()'.`
    );
  }
  return JSON.parse(Fs.readFileSync(recordPath, 'utf8'));
};

/**
 * Stores the result of one test. A retry of the same test replaces the earlier result. The test id
 * alone is not unique: Playwright builds it from the path below the config's test folder, so two
 * plugins with the same scenario folder and test titles share it.
 */
export const saveUpgradeTestResult = (
  runDir: string,
  testId: string,
  result: UpgradeTestResult
): void => {
  writeJson(
    Path.join(getResultsDir(runDir, result.phase), `${result.scenario}-${testId}.json`),
    result
  );
};

export const readUpgradeTestResults = (
  runDir: string,
  phase: UpgradePhase
): UpgradeTestResult[] => {
  const resultsDir = getResultsDir(runDir, phase);
  if (!Fs.existsSync(resultsDir)) {
    return [];
  }
  return Fs.readdirSync(resultsDir)
    .filter((fileName) => fileName.endsWith('.json'))
    .sort()
    .map((fileName) => JSON.parse(Fs.readFileSync(Path.join(resultsDir, fileName), 'utf8')));
};

/** A scenario counts as prepared when its prepare ran and every prepare test passed. */
export const isUpgradeScenarioPrepared = (runDir: string, scenario: string): boolean => {
  const results = readUpgradeTestResults(runDir, 'prepare').filter(
    (result) => result.scenario === scenario
  );
  return results.length > 0 && results.every(({ status }) => status === 'passed');
};

const getOutcome = (
  prepare: UpgradeTestResult[],
  verify: UpgradeTestResult[],
  upgradeFailed: boolean
): UpgradeScenarioOutcome => {
  if (prepare.length === 0 || prepare.some(({ status }) => status !== 'passed')) {
    return 'prepare failed';
  }
  const verifyThatRan = verify.filter(({ status }) => status !== 'skipped');
  if (verifyThatRan.length === 0) {
    return upgradeFailed ? 'upgrade failed' : 'verify did not run';
  }
  return verifyThatRan.every(({ status }) => status === 'passed') ? 'passed' : 'verify failed';
};

/** One line per scenario that produced any result. A prepared scenario without a verify result is not a pass. */
export const summarizeUpgradeRun = (
  runDir: string,
  { upgradeFailed = false }: SummarizeUpgradeRunOptions = {}
): UpgradeScenarioSummary[] => {
  const prepare = readUpgradeTestResults(runDir, 'prepare');
  const verify = readUpgradeTestResults(runDir, 'verify');
  const dirs = new Map<string, string>();
  for (const { scenario, dir } of [...prepare, ...verify]) {
    dirs.set(scenario, dir);
  }

  return [...dirs.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([scenario, dir]) => ({
      scenario,
      dir,
      outcome: getOutcome(
        prepare.filter((result) => result.scenario === scenario),
        verify.filter((result) => result.scenario === scenario),
        upgradeFailed
      ),
    }));
};
