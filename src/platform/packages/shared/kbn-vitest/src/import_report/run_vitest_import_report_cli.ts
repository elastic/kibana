/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'node:child_process';
import Fs from 'node:fs/promises';
import Os from 'node:os';
import Path from 'node:path';

import Table from 'cli-table3';
import { createFlagError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import { findPackageForPath } from '@kbn/repo-packages';

import {
  createImportReport,
  findImportChains,
  getPackageName,
  type ImportChain,
  type ImportRecord,
  type ImportReport,
} from './import_report';

const fmt = (value: number): string => value.toLocaleString('en-US');

const formatTable = (head: string[], rows: string[][]): string => {
  const table = new Table({ head });
  for (const row of rows) {
    table.push(row);
  }
  return table.toString();
};

const formatReport = ({ modules, testFiles, packages }: ImportReport, top: number): string => {
  const perTestFile = testFiles.length ? Math.round(modules / testFiles.length) : 0;
  return [
    `${fmt(testFiles.length)} test files loaded ${fmt(modules)} modules (${fmt(perTestFile)} per test file)`,
    '',
    `Packages with the most modules loaded (top ${top}):`,
    formatTable(
      ['modules', 'test files', 'per test file', 'package'],
      packages
        .slice(0, top)
        .map(({ name, modules: count, testFiles: files }) => [
          fmt(count),
          fmt(files),
          fmt(Math.round(count / files)),
          name,
        ])
    ),
    '',
    `Test files that load the most modules (top ${top}):`,
    formatTable(
      ['modules', 'test file'],
      testFiles.slice(0, top).map(({ testFile, modules: count }) => [fmt(count), testFile])
    ),
  ].join('\n');
};

const formatChains = (
  packageName: string,
  chains: ImportChain[],
  testFileCount: number
): string => {
  const loadedBy = chains.reduce((sum, { testFiles }) => sum + testFiles.length, 0);
  if (loadedBy === 0) {
    return `No test file loaded ${packageName}.`;
  }

  return [
    `Why ${packageName} is loaded (${fmt(loadedBy)} of ${fmt(testFileCount)} test files):`,
    ...chains.map(({ chain, testFiles }) =>
      [
        '',
        `  ${testFiles.length === 1 ? testFiles[0] : `${fmt(testFiles.length)} test files, e.g. ${testFiles[0]}`}`,
        ...chain.map((entry) => `  → ${entry}`),
      ].join('\n')
    ),
  ].join('\n');
};

const runVitestWithReportDir = (args: string[], reportDir: string): Promise<number> =>
  new Promise((resolveExit, rejectExit) => {
    const child = spawn(process.execPath, ['scripts/vitest.js', ...args], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        KBN_VITEST_IMPORT_REPORT_DIR: reportDir,
      },
    });
    child.on('error', rejectExit);
    child.on('close', (code) => resolveExit(code ?? 1));
  });

/** Runs a Vitest config and reports loaded module counts and `--why` import chains. */
export const runVitestImportReportCli = (): void => {
  run(
    async ({ flagsReader, log }) => {
      const config = flagsReader.requiredString('config');
      const shard = flagsReader.string('shard');
      const why = flagsReader.arrayOfStrings('why') ?? [];
      const top = flagsReader.number('top') ?? 20;
      const jsonPath = flagsReader.path('json');

      if (!Number.isInteger(top) || top <= 0) {
        throw createFlagError('Expected --top to be a positive integer');
      }

      const reportDir = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'kbn-vitest-import-report-'));
      try {
        const exitCode = await runVitestWithReportDir(
          [
            '--config',
            config,
            ...(shard ? ['--shard', shard] : []),
            '--passWithNoTests',
            ...flagsReader.getPositionals(),
          ],
          reportDir
        );

        const files = await Fs.readdir(reportDir);
        const records: ImportRecord[] = await Promise.all(
          files.map(async (name) =>
            JSON.parse(await Fs.readFile(Path.join(reportDir, name), 'utf8'))
          )
        );

        if (records.length === 0) {
          throw new Error(
            `Vitest exited with code ${exitCode} without recording any test file imports`
          );
        }

        const packageNames = new Map<string, string>();
        const getPackage = (filePath: string): string => {
          let name = packageNames.get(filePath);
          if (name === undefined) {
            name = getPackageName(
              filePath,
              REPO_ROOT,
              (file) => findPackageForPath(REPO_ROOT, file)?.id
            );
            packageNames.set(filePath, name);
          }
          return name;
        };

        const report = createImportReport(records, REPO_ROOT, getPackage);
        log.write(`\n${formatReport(report, top)}`);

        for (const pkgName of why) {
          const chains = findImportChains(records, pkgName, REPO_ROOT, getPackage);
          log.write(`\n${formatChains(pkgName, chains, records.length)}`);
        }

        if (jsonPath) {
          await Fs.writeFile(jsonPath, JSON.stringify(report, null, 2));
          log.success(`Wrote ${jsonPath}`);
        }

        if (exitCode !== 0) {
          log.warning(
            `Vitest exited with code ${exitCode}; the report covers the test files that ran.`
          );
        }
      } finally {
        await Fs.rm(reportDir, { recursive: true, force: true });
      }
    },
    {
      usage: 'node scripts/vitest_import_report --config <path> [options] [test path patterns...]',
      description:
        'Runs a Vitest config and reports modules loaded per test file, per package, and import chains for --why.',
      flags: {
        string: ['config', 'shard', 'why', 'top', 'json'],
        help: `
          --config           Vitest config to run (required)
          --shard            Run one shard of the config, e.g. 1/4
          --why <package>    Print import chains loading this npm package or Kibana module id
          --top <n>          Rows per table, default 20
          --json <path>      Write full report as JSON
        `,
      },
    }
  );
};
