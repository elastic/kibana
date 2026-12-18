/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import { readFileSync } from 'fs';

import { CiStatsReporter } from '@kbn/ci-stats-reporter';
import { createFailError, createFlagError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import {
  SCOUT_REPORTER_ES_API_KEY,
  SCOUT_REPORTER_ES_URL,
  SCOUT_REPORTER_ES_VERIFY_CERTS,
  SCOUT_TEST_RUN_SCOPE,
} from '@kbn/scout-info';
import { getValidatedESClient } from '@kbn/scout-reporting';
import type { ToolingLog } from '@kbn/tooling-log';
import { globby } from 'globby';
import normalize from 'normalize-path';
import { getBuildkiteMetadata } from './buildkite_metadata';
import type { BuildkiteMetadata } from './buildkite_metadata';
import { reportConsistentFailureIssues } from './consistent_failure_issues';
import { ExistingFailedTestIssues } from './existing_failed_test_issues';
import { generateScoutTestFailureArtifacts } from './generate_scout_test_failure_artifacts';
import type { TestFailure } from './get_failures';
import { DEFAULT_GITHUB_REPO, GithubApi } from './github_api';
import { processJUnitReports } from './process_junit_reports';
import type { ProcessReportsParams } from './process_reports_types';
import { processScoutReports } from './process_scout_reports';

const DEFAULT_PATTERNS = [Path.resolve(REPO_ROOT, 'target/junit/**/*.xml')];
const DISABLE_MISSING_TEST_REPORT_ERRORS =
  process.env.DISABLE_MISSING_TEST_REPORT_ERRORS === 'true';
/** `owner/name`, as GitHub spells a repository. */
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
/** What `SCOUT_TEST_RUN_SCOPE` reads as when the build declared no run scope. */
const UNDECLARED_RUN_SCOPE = 'unknown';
/** The clone URL of `elastic/kibana`, over HTTPS or SSH, as `BUILDKITE_REPO` gives it. */
const KIBANA_REPO_URL = /[/:]elastic\/kibana(\.git)?$/;

/**
 * Checks the job's failures for tests that broke, by the Scout test events, and files a suite
 * issue in `repo` for each file that has one. Skipped, with a warning, outside Buildkite or
 * without the test events cluster.
 */
async function checkConsistentFailures({
  log,
  failures,
  repo,
  replacePerTestIssues,
  jobRetries,
  dryRun,
}: {
  log: ToolingLog;
  failures: TestFailure[];
  repo: string;
  replacePerTestIssues: boolean;
  jobRetries: number;
  dryRun: boolean;
}) {
  const {
    BUILDKITE_PIPELINE_SLUG: pipeline,
    BUILDKITE_BRANCH: branch,
    BUILDKITE_REPO: buildRepo = '',
  } = process.env;
  if (!pipeline || !branch) {
    log.warning('Not in a Buildkite job, skipping the consistent failure check');
    return;
  }
  if (!SCOUT_REPORTER_ES_URL || !SCOUT_REPORTER_ES_API_KEY) {
    log.warning('SCOUT_REPORTER_ES_URL or API key not set, skipping the consistent failure check');
    return;
  }
  const es = await getValidatedESClient(
    {
      node: SCOUT_REPORTER_ES_URL,
      auth: { apiKey: SCOUT_REPORTER_ES_API_KEY },
      tls: { rejectUnauthorized: SCOUT_REPORTER_ES_VERIFY_CERTS },
    },
    { log }
  );
  try {
    await reportConsistentFailureIssues({
      log,
      failures,
      es,
      github: new GithubApi({ log, token: process.env.GITHUB_TOKEN, dryRun, repo }),
      repo,
      build: {
        pipeline,
        branch,
        ...(SCOUT_TEST_RUN_SCOPE !== UNDECLARED_RUN_SCOPE
          ? { runScope: SCOUT_TEST_RUN_SCOPE }
          : {}),
      },
      replacePerTestIssues,
      jobRetries,
      kibanaCommits: KIBANA_REPO_URL.test(buildRepo),
      dryRun,
    });
  } finally {
    await es.close();
  }
}

// Whether failures get per-test issues (the legacy behaviour, default): a new one for a test no
// issue tracks yet, a comment on an existing one. 'false' leaves issues to the daily flaky suite
// reporter and `--report-failing-suites`, which replace the per-test issues with suite issues;
// suite issues are updated either way. Set in the pipeline env, flip back to fall back.
const PER_TEST_ISSUES = process.env.REPORT_FAILED_TESTS_PER_TEST_ISSUES !== 'false';

export function runFailedTestsReporterCli() {
  run(
    async ({ log, flags }) => {
      const indexInEs = Boolean(flags['index-errors']);
      const reportUpdate = Boolean(flags['report-update']);

      let updateGithub = Boolean(flags['github-update']);
      if (updateGithub && !process.env.GITHUB_TOKEN) {
        throw createFailError(
          'GITHUB_TOKEN environment variable must be set, otherwise use --no-github-update flag'
        );
      }

      const reportFailingSuites = Boolean(flags['report-failing-suites']);
      const failingSuitesRepo = flags['failing-suites-repo'];
      if (
        reportFailingSuites &&
        (typeof failingSuitesRepo !== 'string' || !REPO_PATTERN.test(failingSuitesRepo))
      ) {
        throw createFlagError('--failing-suites-repo must be of the form owner/name');
      }
      const jobRetries = Number(flags['failing-suites-job-retries']);
      if (reportFailingSuites && !(Number.isInteger(jobRetries) && jobRetries >= 0)) {
        throw createFlagError('--failing-suites-job-retries must be a non-negative integer');
      }

      let branch: string = '';
      let pipeline: string = '';
      let prependTitle: string = '';
      if (updateGithub) {
        branch = process.env.BUILDKITE_BRANCH || '';
        pipeline = process.env.BUILDKITE_PIPELINE_SLUG || '';
        updateGithub = process.env.REPORT_FAILED_TESTS_TO_GITHUB === 'true';
        prependTitle = process.env.PREPEND_FAILURE_TITLE || '';

        if (!branch) {
          throw createFailError(
            'Unable to determine originating branch from job name or other environment variables'
          );
        }
      }

      const githubApi = new GithubApi({
        log,
        token: process.env.GITHUB_TOKEN,
        dryRun: !updateGithub,
      });

      const bkMeta = getBuildkiteMetadata();

      try {
        const buildUrl = flags['build-url'] || (updateGithub ? '' : 'http://buildUrl');
        if (typeof buildUrl !== 'string' || !buildUrl) {
          throw createFlagError('Missing --build-url or process.env.BUILD_URL');
        }

        const patterns = (flags._.length ? flags._ : DEFAULT_PATTERNS).map((p) =>
          normalize(Path.resolve(p))
        );
        log.info('Searching for reports at', patterns);
        const reportPaths = await globby(patterns, {
          absolute: true,
        });

        if (!reportPaths.length && DISABLE_MISSING_TEST_REPORT_ERRORS) {
          // it is fine for code coverage to not have test results
          return;
        }

        if (reportPaths.length) {
          log.info('found', reportPaths.length, 'reports', reportPaths);
          if (!PER_TEST_ISSUES) {
            log.info(
              'REPORT_FAILED_TESTS_PER_TEST_ISSUES=false: per-test issues will be neither opened nor updated, only suite issues'
            );
          }

          const existingIssues = new ExistingFailedTestIssues(log);

          // An omitted string flag is parsed as ''.
          const metadataPath = flags['report-job-metadata'];
          const origins: Record<string, BuildkiteMetadata> =
            typeof metadataPath === 'string' && metadataPath
              ? JSON.parse(readFileSync(metadataPath, 'utf8'))
              : { [process.cwd()]: bkMeta };
          const batches = Object.entries(origins).map(([directory, metadata]) => ({
            directory,
            metadata,
            jobUrl: (metadataPath && metadata.jobUrl) || buildUrl,
            reports: new Array<string>(),
          }));
          for (const reportPath of reportPaths) {
            const batch = metadataPath
              ? batches.find(({ directory }) => reportPath.startsWith(`${directory}${Path.sep}`))
              : batches[0];
            if (!batch) {
              throw createFlagError(`Missing originating job metadata for ${reportPath}`);
            }
            batch.reports.push(reportPath);
          }
          const failures: TestFailure[] = [];
          for (const { directory, metadata, reports, jobUrl } of batches) {
            const params: ProcessReportsParams = {
              log,
              existingIssues,
              buildUrl: jobUrl,
              githubApi,
              branch,
              pipeline,
              prependTitle,
              updateGithub,
              perTestIssues: PER_TEST_ISSUES,
              // the suite issues come from the repository the per-test issues are in
              suiteIssueComments: !(
                reportFailingSuites && failingSuitesRepo === DEFAULT_GITHUB_REPO
              ),
              indexInEs,
              reportUpdate,
              bkMeta: metadata,
            };
            failures.push(
              ...(await processJUnitReports(
                reports.filter((p) => p.endsWith('.xml')),
                params
              )),
              ...(await processScoutReports(
                reports.filter((p) => p.endsWith('.ndjson')),
                params
              ))
            );
            await generateScoutTestFailureArtifacts({ log, bkMeta: metadata, cwd: directory });
          }

          if (reportFailingSuites && typeof failingSuitesRepo === 'string') {
            log.info(
              `Failing suite issues: on, filed in ${failingSuitesRepo} after the per-test issues`
            );
            // the per-test issues above are filed, the annotations still to come: never fail the job's reporting over this
            try {
              await checkConsistentFailures({
                log,
                failures,
                repo: failingSuitesRepo,
                replacePerTestIssues: !PER_TEST_ISSUES,
                jobRetries,
                dryRun: !updateGithub,
              });
            } catch (error) {
              log.error(`The consistent failure check failed: ${error}`);
            }
          }
        }
      } finally {
        await CiStatsReporter.fromEnv(log).metrics([
          {
            group: 'github api request count',
            id: `failed test reporter`,
            value: githubApi.getRequestCount(),
            meta: Object.fromEntries(
              Object.entries(bkMeta).map(
                ([k, v]) => [`buildkite${k[0].toUpperCase()}${k.slice(1)}`, v] as const
              )
            ),
          },
        ]);
      }
    },
    {
      description: `a cli that opens issues or updates existing issues based on junit reports`,
      flags: {
        boolean: ['github-update', 'report-update', 'report-failing-suites'],
        string: [
          'build-url',
          'report-job-metadata',
          'failing-suites-repo',
          'failing-suites-job-retries',
        ],
        default: {
          'github-update': true,
          'report-update': true,
          'index-errors': true,
          'build-url': process.env.BUILD_URL,
          'report-failing-suites': process.env.REPORT_FAILING_SUITES === 'true',
          'failing-suites-repo': process.env.FAILING_SUITES_REPO || 'elastic/kibana',
          'failing-suites-job-retries': process.env.FAILING_SUITES_JOB_RETRIES || '1',
        },
        help: `
        --no-github-update       Execute the CLI without writing to Github
        --no-report-update       Execute the CLI without writing to the JUnit reports
        --no-index-errors        Execute the CLI without indexing failures into Elasticsearch
        --build-url              URL of the failed build, defaults to process.env.BUILD_URL
        --report-job-metadata    JSON file mapping absolute report directories to their originating
                                 Buildkite job metadata

        Failing suite issues, filed in addition to the per-test issues above. Off unless
        process.env.REPORT_FAILING_SUITES is 'true'; writes follow --github-update.
        --report-failing-suites  Also file one issue per test file whose tests broke on this
                                 pipeline and branch: after passing, they failed every attempt of
                                 one build and failed in another close by, by the Scout test events
        --failing-suites-repo    owner/name of the repository those issues go to, defaults to
                                 process.env.FAILING_SUITES_REPO, then elastic/kibana
        --failing-suites-job-retries  Times this pipeline's jobs retry a test failure, which a build
                                 waits for before it has failed every attempt, defaults to
                                 process.env.FAILING_SUITES_JOB_RETRIES, then 1
      `,
      },
    }
  );
}
