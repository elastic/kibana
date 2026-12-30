/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import type { UpgradePhase } from './constants';
import {
  getUpgradePhaseOfSpec,
  getUpgradeScenario,
  isUpgradeScenarioPrepared,
  loadUpgradeRecord,
  saveUpgradeRecord,
  saveUpgradeTestResult,
  summarizeUpgradeRun,
  type UpgradeTestStatus,
} from './run_files';

const REPO_ROOT = Path.resolve('/repo');
const specIn = (scenarioDir: string, fileName: string): string =>
  Path.join(REPO_ROOT, 'x-pack/plugins/foo/test/scout_upgrade/api/tests', scenarioDir, fileName);

describe('upgrade run files', () => {
  let runDir: string;
  let testCount = 0;

  const addResult = (scenario: string, phase: UpgradePhase, status: UpgradeTestStatus): void => {
    testCount++;
    saveUpgradeTestResult(runDir, `test-${testCount}`, {
      scenario,
      dir: `some/dir/${scenario}`,
      phase,
      title: `test ${testCount}`,
      status,
    });
  };

  beforeEach(() => {
    runDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'scout-upgrade-'));
  });

  afterEach(() => {
    Fs.rmSync(runDir, { recursive: true, force: true });
  });

  describe('getUpgradeScenario', () => {
    it('gives prepare and verify of one folder the same scenario and space', () => {
      const prepare = getUpgradeScenario(specIn('snoozed_rule', 'prepare.spec.ts'), REPO_ROOT);
      const verify = getUpgradeScenario(specIn('snoozed_rule', 'verify.spec.ts'), REPO_ROOT);

      expect(prepare).toEqual(verify);
      expect(prepare.id).toMatch(/^snoozed_rule-[0-9a-f]{6}$/);
      expect(prepare.spaceId).toBe(`upgrade-${prepare.id}`);
      expect(prepare.dir).toBe('x-pack/plugins/foo/test/scout_upgrade/api/tests/snoozed_rule');
    });

    it('tells folders of the same name in different plugins apart', () => {
      const inFoo = getUpgradeScenario(specIn('dashboard', 'prepare.spec.ts'), REPO_ROOT);
      const inBar = getUpgradeScenario(
        Path.join(REPO_ROOT, 'x-pack/plugins/bar/test/scout_upgrade/api/tests/dashboard/a.ts'),
        REPO_ROOT
      );

      expect(inFoo.id).not.toBe(inBar.id);
    });

    it('only uses characters that a space id accepts', () => {
      const { spaceId } = getUpgradeScenario(
        specIn('My Scenario.v2', 'prepare.spec.ts'),
        REPO_ROOT
      );

      expect(spaceId).toMatch(/^[a-z0-9_-]+$/);
    });
  });

  describe('getUpgradePhaseOfSpec', () => {
    it('reads the phase from the file name', () => {
      expect(getUpgradePhaseOfSpec(specIn('a', 'prepare.spec.ts'))).toBe('prepare');
      expect(getUpgradePhaseOfSpec(specIn('a', 'verify.spec.ts'))).toBe('verify');
      expect(getUpgradePhaseOfSpec(specIn('a', 'other.spec.ts'))).toBeUndefined();
    });
  });

  describe('records', () => {
    it('merges several saves and returns them on load', () => {
      saveUpgradeRecord(runDir, 'scenario-a', { ruleId: 'r1' });
      saveUpgradeRecord(runDir, 'scenario-a', { count: 2 });

      expect(loadUpgradeRecord(runDir, 'scenario-a')).toEqual({ ruleId: 'r1', count: 2 });
    });

    it('fails with a clear message when prepare saved nothing', () => {
      expect(() => loadUpgradeRecord(runDir, 'scenario-a')).toThrow(/No record found/);
    });
  });

  describe('isUpgradeScenarioPrepared', () => {
    it('is true when every prepare test passed', () => {
      addResult('scenario-a', 'prepare', 'passed');
      addResult('scenario-a', 'prepare', 'passed');

      expect(isUpgradeScenarioPrepared(runDir, 'scenario-a')).toBe(true);
    });

    it('is false when a prepare test failed or none ran', () => {
      addResult('scenario-a', 'prepare', 'passed');
      addResult('scenario-a', 'prepare', 'failed');

      expect(isUpgradeScenarioPrepared(runDir, 'scenario-a')).toBe(false);
      expect(isUpgradeScenarioPrepared(runDir, 'scenario-b')).toBe(false);
    });
  });

  describe('summarizeUpgradeRun', () => {
    it('reports each scenario with its own outcome', () => {
      addResult('passes', 'prepare', 'passed');
      addResult('passes', 'verify', 'passed');
      addResult('prepare-fails', 'prepare', 'failed');
      addResult('prepare-fails', 'verify', 'skipped');
      addResult('verify-fails', 'prepare', 'passed');
      addResult('verify-fails', 'verify', 'passed');
      addResult('verify-fails', 'verify', 'timedOut');

      expect(
        summarizeUpgradeRun(runDir).map(({ scenario, outcome }) => [scenario, outcome])
      ).toEqual([
        ['passes', 'passed'],
        ['prepare-fails', 'prepare failed'],
        ['verify-fails', 'verify failed'],
      ]);
    });

    it('does not count a prepared scenario without a verify result as passed', () => {
      addResult('no-verify', 'prepare', 'passed');
      addResult('skipped-verify', 'prepare', 'passed');
      addResult('skipped-verify', 'verify', 'skipped');

      expect(summarizeUpgradeRun(runDir).map(({ outcome }) => outcome)).toEqual([
        'verify did not run',
        'verify did not run',
      ]);
    });

    it('reports prepared scenarios as upgrade failed when the upgrade failed', () => {
      addResult('prepared', 'prepare', 'passed');
      addResult('prepare-fails', 'prepare', 'failed');

      expect(
        summarizeUpgradeRun(runDir, { upgradeFailed: true }).map(({ scenario, outcome }) => [
          scenario,
          outcome,
        ])
      ).toEqual([
        ['prepare-fails', 'prepare failed'],
        ['prepared', 'upgrade failed'],
      ]);
    });

    it('lets a retry replace the earlier result of the same test', () => {
      addResult('retried', 'prepare', 'passed');
      const result = {
        scenario: 'retried',
        dir: 'some/dir/retried',
        phase: 'verify',
        title: 'flaky check',
      } as const;
      saveUpgradeTestResult(runDir, 'same-test', { ...result, status: 'failed' });
      saveUpgradeTestResult(runDir, 'same-test', { ...result, status: 'passed' });

      expect(summarizeUpgradeRun(runDir)).toEqual([
        { scenario: 'retried', dir: 'some/dir/retried', outcome: 'passed' },
      ]);
    });

    it('keeps the results of two scenarios that share a test id apart', () => {
      for (const scenario of ['data_view-aaaaaa', 'data_view-bbbbbb']) {
        const result = { scenario, dir: `some/dir/${scenario}`, title: 'same title' } as const;
        saveUpgradeTestResult(runDir, 'same-test', {
          ...result,
          phase: 'prepare',
          status: 'passed',
        });
        saveUpgradeTestResult(runDir, 'same-test', {
          ...result,
          phase: 'verify',
          status: 'passed',
        });
      }

      expect(
        summarizeUpgradeRun(runDir).map(({ scenario, outcome }) => [scenario, outcome])
      ).toEqual([
        ['data_view-aaaaaa', 'passed'],
        ['data_view-bbbbbb', 'passed'],
      ]);
    });

    it('returns nothing when no test reported', () => {
      expect(summarizeUpgradeRun(runDir)).toEqual([]);
    });
  });
});
