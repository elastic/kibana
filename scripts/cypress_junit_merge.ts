/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export interface MergeCypressJunitOptions {
  readonly suite: string;
  readonly reportName?: string;
  readonly rootDir?: string;
}

const DEFAULT_ROOT_DIR = resolve(import.meta.dirname, '..');

const USAGE = `Usage: node scripts/cypress_junit_merge.ts --suite <name> [--report-name <name>] [--root-dir <path>]

Merges Mochawesome JSON reports, optionally transforms Cypress JUnit XML reports,
and copies the resulting XML files into target/junit/.

Options:
  --suite <name>         Target suite directory under target/ (e.g. kibana-security-solution)
  --report-name <name>   Report name prefix for junit_transformer; omit to skip transformation
  --root-dir <path>      Kibana repository root (defaults to parent of scripts/)
  -h, --help             Show this help message
`;

/** Merge Mochawesome reports, transform Cypress JUnit XML when configured, and copy XML to target/junit. */
export function mergeCypressJunit(options: MergeCypressJunitOptions): void {
  const { suite, reportName } = options;
  const rootDir = options.rootDir ?? DEFAULT_ROOT_DIR;

  validateSuiteName(suite);

  const resultsDir = join(rootDir, 'target', suite, 'cypress', 'results');
  const junitDir = join(rootDir, 'target', 'junit');

  if (!existsSync(resultsDir)) {
    process.stderr.write(`No Cypress results directory found at ${resultsDir}; skipping merge.\n`);
    return;
  }

  mergeMochawesomeReports(resultsDir);

  if (reportName) {
    transformJunitReports(rootDir, resultsDir, reportName);
  }

  copyJunitXmlFiles(resultsDir, junitDir);
}

function validateSuiteName(suite: string): void {
  if (!suite || suite.includes('/') || suite.includes('\\') || suite.includes('..')) {
    throw new Error(`Invalid --suite value: "${suite}"`);
  }
}

function mergeMochawesomeReports(resultsDir: string): void {
  const mochawesomeFiles = readdirSync(resultsDir)
    .filter((file) => file.startsWith('mochawesome') && file.endsWith('.json'))
    .sort()
    .map((file) => join(resultsDir, file));

  if (mochawesomeFiles.length === 0) {
    process.stderr.write(
      `No mochawesome*.json files found in ${resultsDir}; skipping HTML report merge.\n`
    );
    return;
  }

  const binDir = join(DEFAULT_ROOT_DIR, 'node_modules', '.bin');
  const outputPath = join(resultsDir, 'output.json');

  const execOpts: ExecFileSyncOptionsWithStringEncoding = {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  };
  const mergedJson = execFileSync(join(binDir, 'mochawesome-merge'), mochawesomeFiles, execOpts);
  writeFileSync(outputPath, mergedJson, 'utf8');

  execFileSync(join(binDir, 'marge'), [outputPath, '--reportDir', resultsDir], {
    stdio: 'inherit',
  });
}

function transformJunitReports(rootDir: string, resultsDir: string, reportName: string): void {
  const transformerEntry = join(
    DEFAULT_ROOT_DIR,
    'x-pack',
    'solutions',
    'security',
    'plugins',
    'security_solution',
    'scripts',
    'junit_transformer'
  );

  execFileSync(
    process.execPath,
    [
      transformerEntry,
      '--pathPattern',
      join(resultsDir, '*.xml'),
      '--rootDirectory',
      rootDir,
      '--reportName',
      reportName,
      '--writeInPlace',
    ],
    { stdio: 'inherit' }
  );
}

function copyJunitXmlFiles(resultsDir: string, junitDir: string): void {
  const xmlFiles = readdirSync(resultsDir)
    .filter((file) => file.endsWith('.xml'))
    .sort();

  if (xmlFiles.length === 0) {
    process.stderr.write(
      `No JUnit XML files found in ${resultsDir}; nothing copied to ${junitDir}.\n`
    );
    return;
  }

  mkdirSync(junitDir, { recursive: true });
  for (const file of xmlFiles) {
    copyFileSync(join(resultsDir, file), join(junitDir, file));
  }
}

function runCli(argv: readonly string[]): void {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      suite: { type: 'string' },
      'report-name': { type: 'string' },
      'root-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  });

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  if (!values.suite) {
    process.stderr.write(`Error: --suite is required.\n\n${USAGE}`);
    process.exit(1);
  }

  mergeCypressJunit({
    suite: values.suite,
    reportName: values['report-name'],
    rootDir: values['root-dir'],
  });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  runCli(process.argv.slice(2));
}
