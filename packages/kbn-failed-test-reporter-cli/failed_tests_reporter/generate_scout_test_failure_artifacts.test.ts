/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import os from 'os';
import Path from 'path';

import { ToolingLog } from '@kbn/tooling-log';

import type { ExistingFailedTestIssues } from './existing_failed_test_issues';
import { generateScoutTestFailureArtifacts } from './generate_scout_test_failure_artifacts';
import { SCOUT_GITHUB_ISSUES_FILENAME } from './process_scout_reports';

const REPORT_DIR = Path.join(
  '.scout',
  'reports',
  'scout-playwright-test-failures-2024-01-01T00-00-00'
);

const FAILURE_HTML = '<html><body>failure report</body></html>';

const readArtifactFor = (name: string) => {
  const dir = Path.join('target', 'test_failures');
  const jsonFiles = fs.readdirSync(dir).filter((file) => file.endsWith('.json'));
  for (const file of jsonFiles) {
    const content = JSON.parse(fs.readFileSync(Path.join(dir, file), 'utf-8'));
    if (content.name === name) {
      return content;
    }
  }
  throw new Error(`No artifact found for "${name}"`);
};

describe('generateScoutTestFailureArtifacts', () => {
  let tempDir: string;
  let prevCwd: string;
  let reportDir: string;

  const log = new ToolingLog();

  beforeEach(() => {
    prevCwd = process.cwd();
    tempDir = fs.mkdtempSync(Path.join(os.tmpdir(), 'scout-artifacts-'));
    process.chdir(tempDir);

    reportDir = Path.join(tempDir, REPORT_DIR);
    fs.mkdirSync(reportDir, { recursive: true });

    fs.writeFileSync(Path.join(reportDir, 'with-issue.html'), FAILURE_HTML, 'utf-8');
    fs.writeFileSync(Path.join(reportDir, 'without-issue.html'), FAILURE_HTML, 'utf-8');
    fs.writeFileSync(
      Path.join(reportDir, 'test-failures-summary.json'),
      JSON.stringify([
        { name: 'suite - tracked failure', htmlReportFilename: 'with-issue.html' },
        { name: 'suite - untracked failure', htmlReportFilename: 'without-issue.html' },
      ]),
      'utf-8'
    );
  });

  afterEach(() => {
    process.chdir(prevCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('carries the GitHub issue link and failure count into the artifact', async () => {
    // `processScoutReports` persists this sidecar keyed by failure id (the html filename stem).
    fs.writeFileSync(
      Path.join(reportDir, SCOUT_GITHUB_ISSUES_FILENAME),
      JSON.stringify({
        'with-issue': {
          githubIssue: 'https://github.com/elastic/kibana/issues/123',
          failureCount: 6,
        },
      }),
      'utf-8'
    );

    await generateScoutTestFailureArtifacts({ log, bkMeta: {} });

    const artifact = readArtifactFor('suite - tracked failure');
    expect(artifact.githubIssue).toBe('https://github.com/elastic/kibana/issues/123');
    expect(artifact.failureCount).toBe(6);
  });

  it('omits the GitHub fields when there is no tracked issue for the failure', async () => {
    await generateScoutTestFailureArtifacts({ log, bkMeta: {} });

    const artifact = readArtifactFor('suite - untracked failure');
    expect(artifact).not.toHaveProperty('githubIssue');
    expect(artifact).not.toHaveProperty('failureCount');
    expect(artifact).not.toHaveProperty('infraReason');
  });

  it('carries the infra failure reason into the artifact', async () => {
    const infraReason = { category: 'cdn', message: 'Kibana bundles failed to load from the CDN.' };
    fs.writeFileSync(
      Path.join(reportDir, SCOUT_GITHUB_ISSUES_FILENAME),
      JSON.stringify({ 'without-issue': { infraReason } }),
      'utf-8'
    );

    await generateScoutTestFailureArtifacts({ log, bkMeta: {} });

    const artifact = readArtifactFor('suite - untracked failure');
    expect(artifact.infraReason).toEqual(infraReason);
    expect(artifact).not.toHaveProperty('githubIssue');
  });

  describe('with a test that passed on a retry', () => {
    beforeEach(() => {
      fs.writeFileSync(
        Path.join(reportDir, 'test-failures-summary.json'),
        JSON.stringify([
          {
            name: 'suite - flaky test',
            htmlReportFilename: 'with-issue.html',
            flaky: true,
            target: 'local-stateful-classic',
            suite: 'suite',
            title: 'flaky test',
            location: 'path/to/flaky.spec.ts',
          },
          { name: 'suite - failed test', htmlReportFilename: 'without-issue.html' },
        ]),
        'utf-8'
      );
    });

    const createExistingIssues = (overrides: Partial<ExistingFailedTestIssues> = {}) =>
      ({
        loadForFailures: jest.fn(),
        getSuiteIssueForFailure: jest.fn(),
        getForFailure: jest.fn(),
        ...overrides,
      }) as unknown as jest.Mocked<ExistingFailedTestIssues>;

    const suiteIssue = { github: { htmlUrl: 'https://github.com/elastic/kibana/issues/456' } };
    const testIssue = { github: { htmlUrl: 'https://github.com/elastic/kibana/issues/789' } };

    it('marks only that test as flaky in its artifact', async () => {
      await generateScoutTestFailureArtifacts({ log, bkMeta: {} });

      expect(readArtifactFor('suite - flaky test').flaky).toBe(true);
      expect(readArtifactFor('suite - failed test')).not.toHaveProperty('flaky');
    });

    it('writes only the flaky artifacts when asked to', async () => {
      await generateScoutTestFailureArtifacts({ log, bkMeta: {}, flakyOnly: true });

      expect(readArtifactFor('suite - flaky test').flaky).toBe(true);
      expect(() => readArtifactFor('suite - failed test')).toThrow('No artifact found');
    });

    it('links the suite issue that tracks the flaky test, looked up by its identity', async () => {
      const existingIssues = createExistingIssues({
        getSuiteIssueForFailure: jest.fn().mockReturnValue(suiteIssue),
        getForFailure: jest.fn().mockReturnValue(testIssue),
      });

      await generateScoutTestFailureArtifacts({ log, bkMeta: {}, existingIssues });

      expect(existingIssues.loadForFailures).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'with-issue',
          classname: 'suite',
          name: 'flaky test',
          target: 'local-stateful-classic',
          location: 'path/to/flaky.spec.ts',
        }),
      ]);
      const artifact = readArtifactFor('suite - flaky test');
      expect(artifact.githubIssue).toBe(suiteIssue.github.htmlUrl);
      expect(artifact).not.toHaveProperty('failureCount');
      expect(readArtifactFor('suite - failed test')).not.toHaveProperty('githubIssue');
    });

    it('links the per-test issue when no suite issue tracks the flaky test', async () => {
      const existingIssues = createExistingIssues({
        getForFailure: jest.fn().mockReturnValue(testIssue),
      });

      await generateScoutTestFailureArtifacts({ log, bkMeta: {}, existingIssues });

      expect(readArtifactFor('suite - flaky test').githubIssue).toBe(testIssue.github.htmlUrl);
    });

    it('still writes the flaky artifact when the issue lookup fails', async () => {
      const existingIssues = createExistingIssues({
        loadForFailures: jest.fn().mockRejectedValue(new Error('ci-stats is down')),
      });

      await generateScoutTestFailureArtifacts({ log, bkMeta: {}, existingIssues });

      const artifact = readArtifactFor('suite - flaky test');
      expect(artifact.flaky).toBe(true);
      expect(artifact).not.toHaveProperty('githubIssue');
    });
  });

  it('looks up no issue when no test was flaky', async () => {
    const loadForFailures = jest.fn();
    const existingIssues = { loadForFailures } as unknown as ExistingFailedTestIssues;

    await generateScoutTestFailureArtifacts({ log, bkMeta: {}, existingIssues });

    expect(loadForFailures).not.toHaveBeenCalled();
  });
});
