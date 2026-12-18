/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../../../../../..');
const SCRIPT_PATH = join(REPO_ROOT, 'scripts', 'cypress_junit_merge.ts');

const SAMPLE_JUNIT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="Mocha Tests" time="1.0000" tests="1" failures="0">
  <testsuite name="Root Suite" timestamp="2026-01-01T00:00:00" tests="0" file="cypress/e2e/sample.cy.ts" time="0.0000" failures="0"/>
  <testsuite name="sample suite" timestamp="2026-01-01T00:00:00" tests="1" time="1.0000" failures="0">
    <testcase name="sample suite passes" time="0.1000" classname="passes"/>
  </testsuite>
</testsuites>
`;

const SAMPLE_MOCHAWESOME = JSON.stringify({
  stats: {
    suites: 1,
    tests: 1,
    passes: 1,
    pending: 0,
    failures: 0,
    start: '2026-01-01T00:00:00.000Z',
    end: '2026-01-01T00:00:01.000Z',
    duration: 1000,
    testsRegistered: 1,
    passPercent: 100,
    pendingPercent: 0,
    other: 0,
    hasOther: false,
    skipped: 0,
    hasSkipped: false,
  },
  results: [
    {
      uuid: '11111111-1111-4111-8111-111111111111',
      title: '',
      fullFile: 'cypress/e2e/sample.cy.ts',
      file: 'cypress/e2e/sample.cy.ts',
      beforeHooks: [],
      afterHooks: [],
      tests: [],
      suites: [
        {
          uuid: '22222222-2222-4222-8222-222222222222',
          title: 'sample suite',
          fullFile: '',
          file: '',
          beforeHooks: [],
          afterHooks: [],
          tests: [
            {
              title: 'passes',
              fullTitle: 'sample suite passes',
              timedOut: null,
              duration: 100,
              state: 'passed',
              speed: 'fast',
              pass: true,
              fail: false,
              pending: false,
              context: null,
              code: 'expect(true).to.be.true;',
              err: {},
              uuid: '33333333-3333-4333-8333-333333333333',
              parentUUID: '22222222-2222-4222-8222-222222222222',
              isHook: false,
              skipped: false,
            },
          ],
          suites: [],
          passes: ['33333333-3333-4333-8333-333333333333'],
          failures: [],
          pending: [],
          skipped: [],
          duration: 100,
          root: false,
          rootEmpty: false,
          _timeout: 2000,
        },
      ],
      passes: [],
      failures: [],
      pending: [],
      skipped: [],
      duration: 0,
      root: true,
      rootEmpty: true,
      _timeout: 2000,
    },
  ],
  meta: {
    mocha: { version: '7.0.1' },
    mochawesome: { options: {}, version: '7.1.3' },
    marge: { options: {}, version: '6.2.0' },
  },
});

describe('scripts/cypress_junit_merge.ts', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'cypress-junit-merge-test-'));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('merges mochawesome reports, transforms JUnit XML, and copies to target/junit', () => {
    const resultsDir = join(tempRoot, 'target', 'kibana-osquery', 'cypress', 'results');
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(join(resultsDir, 'mochawesome_001.json'), SAMPLE_MOCHAWESOME, 'utf8');
    writeFileSync(join(resultsDir, 'junit.xml'), SAMPLE_JUNIT_XML, 'utf8');

    execFileSync(
      process.execPath,
      [
        SCRIPT_PATH,
        '--suite',
        'kibana-osquery',
        '--report-name',
        'Osquery Cypress',
        '--root-dir',
        tempRoot,
      ],
      { stdio: 'pipe' }
    );

    expect(existsSync(join(resultsDir, 'output.json'))).toBe(true);
    const copiedXml = readFileSync(join(tempRoot, 'target', 'junit', 'junit.xml'), 'utf8');
    expect(copiedXml).toContain('classname="Osquery Cypress.');
  });

  it('skips junit_transformer when --report-name is omitted', () => {
    const resultsDir = join(tempRoot, 'target', 'kibana-fleet', 'cypress', 'results');
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(join(resultsDir, 'junit.xml'), SAMPLE_JUNIT_XML, 'utf8');

    execFileSync(
      process.execPath,
      [SCRIPT_PATH, '--suite', 'kibana-fleet', '--root-dir', tempRoot],
      { stdio: 'pipe' }
    );

    const copiedXml = readFileSync(join(tempRoot, 'target', 'junit', 'junit.xml'), 'utf8');
    expect(copiedXml).toBe(SAMPLE_JUNIT_XML);
  });

  it('rejects path traversal in --suite', () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [SCRIPT_PATH, '--suite', '../escape', '--root-dir', tempRoot],
        { stdio: 'pipe' }
      )
    ).toThrow();
  });
});
