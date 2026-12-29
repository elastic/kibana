/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'child_process';
import Fs from 'fs/promises';
import Os from 'os';
import Path from 'path';
import { run } from '@kbn/dev-cli-runner';
import { createFlagError } from '@kbn/dev-cli-errors';
import { REPO_ROOT } from '@kbn/repo-info';
import { findPackageForPath } from '@kbn/repo-packages';

import type { ImportChain, ImportRecord, ImportReport } from './import_report';
import { createImportReport, findImportChains, getPackageName } from './import_report';

const runJest = (args: string[], reportDir: string) => {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  const proc = spawn(process.execPath, [Path.join(REPO_ROOT, 'scripts/jest.js'), ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, KBN_JEST_IMPORT_REPORT_DIR: reportDir },
    stdio: 'inherit',
  });
  proc.on('error', reject);
  proc.on('exit', (code) => resolve(code ?? 1));
  return promise;
};

const fmt = (value: number) => value.toLocaleString('en-US');

const formatTable = (header: string[], rows: string[][]) => {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => row[column].length))
  );
  // the last column holds names and stays left-aligned; the others hold numbers
  const formatRow = (row: string[]) =>
    row
      .map((cell, column) =>
        column === row.length - 1 ? cell : cell.padStart(widths[column], ' ')
      )
      .join('  ');
  return [formatRow(header), ...rows.map(formatRow)].map((line) => `  ${line}`).join('\n');
};

const formatReport = ({ modules, testFiles, packages }: ImportReport, top: number) => {
  const perTestFile = testFiles.length ? Math.round(modules / testFiles.length) : 0;
  return [
    `${fmt(testFiles.length)} test files loaded ${fmt(modules)} modules (${fmt(
      perTestFile
    )} per test file)`,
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

const formatTestFiles = (testFiles: string[]) =>
  testFiles.length === 1
    ? testFiles[0]
    : `${fmt(testFiles.length)} test files, e.g. ${testFiles[0]}`;

const formatChains = (packageName: string, chains: ImportChain[], testFileCount: number) => {
  const loadedBy = chains.reduce((sum, { testFiles }) => sum + testFiles.length, 0);
  if (loadedBy === 0) {
    return `No test file loaded ${packageName}.`;
  }

  return [
    `Why ${packageName} is loaded (${fmt(loadedBy)} of ${fmt(testFileCount)} test files):`,
    ...chains.map(({ chain, testFiles }) =>
      ['', `  ${formatTestFiles(testFiles)}`, ...chain.map((path) => `  → ${path}`)].join('\n')
    ),
  ].join('\n');
};

/** Runs a Jest config and reports the modules each test file loads and why a given package is loaded. */
export function runJestImportReportCli(): void {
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

      const reportDir = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'kbn-jest-import-report-'));
      try {
        const exitCode = await runJest(
          [
            '--config',
            config,
            ...(shard ? ['--shard', shard] : []),
            '--passWithNoTests',
            ...flagsReader.getPositionals(),
          ],
          reportDir
        );

        const records: ImportRecord[] = await Promise.all(
          (await Fs.readdir(reportDir)).map(async (name) =>
            JSON.parse(await Fs.readFile(Path.join(reportDir, name), 'utf8'))
          )
        );
        if (records.length === 0) {
          throw new Error(`Jest exited with code ${exitCode} without running any test file`);
        }

        const packageNames = new Map<string, string>();
        const getPackage = (path: string) => {
          let name = packageNames.get(path);
          if (name === undefined) {
            name = getPackageName(
              path,
              REPO_ROOT,
              (file) => findPackageForPath(REPO_ROOT, file)?.id
            );
            packageNames.set(path, name);
          }
          return name;
        };

        const report = createImportReport(records, REPO_ROOT, getPackage);
        log.write(`\n${formatReport(report, top)}`);
        for (const packageName of why) {
          const chains = findImportChains(records, packageName, REPO_ROOT, getPackage);
          log.write(`\n${formatChains(packageName, chains, records.length)}`);
        }

        if (jsonPath) {
          await Fs.writeFile(jsonPath, JSON.stringify(report, null, 2));
          log.success(`Wrote ${jsonPath}`);
        }

        if (exitCode !== 0) {
          log.warning(
            `Jest exited with code ${exitCode}; the report covers the test files that ran.`
          );
        }
      } finally {
        await Fs.rm(reportDir, { recursive: true, force: true });
      }
    },
    {
      usage: 'node scripts/jest_import_report --config <path> [options] [test path patterns...]',
      description: `
        Runs a Jest config and reports how many modules each test file loads, which packages they
        come from, and on request the import chain that first loads a package.
      `,
      flags: {
        string: ['config', 'shard', 'why', 'top', 'json'],
        help: `
          --config           Jest config to run (required)
          --shard            Run one shard of the config, e.g. 1/14
          --why <package>    Print the import chains that load this npm package or Kibana module id;
                             repeat for several packages
          --top <n>          Rows per table, default 20
          --json <path>      Also write the full report (per test file and package counts) as JSON
        `,
      },
    }
  );
}
