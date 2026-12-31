/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client as ESClient } from '@elastic/elasticsearch';
import {
  fetchRecentRuns,
  fetchRunErrors,
  findConsistentFailure,
  verdictOf,
  type BuildRun,
  type BuildVerdict,
  type ConsistentFailure,
  type RunError,
  type TestFramework,
  type TestSetup,
} from '@kbn/scout-reporting';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  distinctIssues,
  closeReplacedIssues,
  replacedIssuesByTest,
  listReplacedIssues,
  withPreviouslyTracked,
} from '../flaky_test_issues/replace_per_test_issues';
import { FLAKY_TEST_SUITE_METADATA_PREFIX } from '../flaky_test_issues/issue_body';
import { plural } from '../flaky_test_issues/markdown';
import {
  candidateIssues,
  describeIssue,
  findMatchingIssues,
  indexIssues,
  type IssueIndex,
  type MatchedIssue,
} from '../flaky_test_issues/match_issues';
import { FAILED_TEST_LABEL, issueLabels } from '../flaky_test_issues/reporter';
import { getScoutTestId, getTestFilePath, isScoutFailure } from './failure_identity';
import {
  breakSuiteMetadata,
  failingPostedAt,
  failingSuiteIssueTitle,
  postedAtKey,
  renderFailingSuiteComment,
  renderFailingSuiteIssueBody,
  type FailingError,
  type FailingSuite,
  type FailingTarget,
  type FailingTest,
  type TargetFailures,
} from './failing_suite_issue';
import type { TestFailure } from './get_failures';
import type { GithubApi, GithubIssue } from './github_api';
import { updateIssueMetadata } from './issue_metadata';
import { testLabel } from './report_failure';

/**
 * Days of the branch's builds the rule looks at: enough for the clean runs it asks for on a busy
 * branch, and a quiet one gets the shorter history the rule accepts.
 */
const HISTORY_DAYS = 4;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Builds named in the log for a test: its latest ones, or the first failing ones of a break. */
const LOGGED_BUILDS = 6;
/** More files breaking at once in one job is a systemic failure, not that many suite breaks. */
export const MAX_NEW_ISSUES_PER_JOB = 5;
/** A suite whose issue was closed in these last days gets it reopened rather than a new one. */
const CLOSED_ISSUES_DAYS = 30;
/** Time between two posts of a break on an issue, per pipeline, branch and run scope. */
const POST_INTERVAL_MS = MS_PER_DAY;

/** What frameworks without a Scout target (Jest, FTR, Cypress) record as the target mode. */
const UNKNOWN_TARGET_MODE = 'unknown';

export interface CurrentBuild {
  pipeline: string;
  branch: string;
  /** The build's `SCOUT_TEST_RUN_SCOPE`; the history is read for that scope only. */
  runScope?: string;
}

export interface ConsistentFailureIssuesOptions {
  log: ToolingLog;
  /** The job's failures, with irrelevant and cascading ones and duplicates left out. */
  failures: readonly TestFailure[];
  es: ESClient;
  /** Client of the repository the issues are filed in. */
  github: GithubApi;
  /** `owner/name` of that repository; team labels are only added in `elastic/kibana`. */
  repo: string;
  build: CurrentBuild;
  /**
   * Replace the open per-test issues of the broken tests with the suite's issue, for a pipeline
   * that no longer opens or updates them: they don't keep the suite from getting an issue, and are
   * closed as its duplicates. Issues labelled `skipped-test` are left open.
   */
  replacePerTestIssues: boolean;
  /** Times the pipeline's jobs retry a test failure, after which it has failed every attempt. */
  jobRetries?: number;
  /** Whether the builds are of `elastic/kibana`, so the issues can link the commits in between. */
  kibanaCommits?: boolean;
  dryRun: boolean;
  now?: Date;
}

export interface SuiteIssueRef {
  filePath: string;
  url: string;
}

export interface ConsistentFailureIssuesSummary {
  /** Issues filed, or that would have been in a dry run. */
  created: SuiteIssueRef[];
  /** Issues already about the suite that were told about the break, reopened if closed. */
  commented: Array<SuiteIssueRef & { reopened: boolean }>;
  /**
   * Suites an issue is already about without a comment: per-test issues, which get their own
   * failure comments unless replaced, or a suite issue the break was posted on less than a day
   * ago.
   */
  tracked: SuiteIssueRef[];
  /** Files of the suites over the cap. */
  skipped: string[];
  /** Per-test issues closed as duplicates of the suite's issue (`replacePerTestIssues`). */
  replaced: string[];
}

interface Candidate {
  failure: TestFailure;
  testId: string;
  framework: TestFramework;
  filePath: string;
}

/** A test that broke in one setup. */
interface Break extends ConsistentFailure {
  candidate: Candidate;
  setup: TestSetup;
  suiteTitle?: string;
}

const frameworkOf = (failure: TestFailure): TestFramework | undefined =>
  isScoutFailure(failure) ? 'playwright' : failure.testType;

/** The failures the test events can tell the history of: one per test id, with a file. */
const candidatesOf = (failures: readonly TestFailure[]): Candidate[] => {
  const byId = new Map<string, Candidate>();
  for (const failure of failures) {
    const testId = getScoutTestId(failure);
    const framework = frameworkOf(failure);
    const filePath = getTestFilePath(failure);
    if (testId && framework && filePath && !byId.has(testId)) {
      byId.set(testId, { failure, testId, framework, filePath });
    }
  }
  return [...byId.values()];
};

const setupLabel = ({ configPath, targetMode }: TestSetup): string =>
  [configPath, targetMode !== UNKNOWN_TARGET_MODE ? targetMode : undefined]
    .filter((part) => part !== undefined)
    .join(' on ') || 'unknown setup';

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

const ownersOf = (failure: TestFailure): string[] =>
  (failure.owners ?? '')
    .split(',')
    .map((owner) => owner.trim())
    .filter(Boolean);

/** The Scout target of a setup; none for a framework that records no target. */
const targetOf = ({ targetMode: mode, targetType: type }: TestSetup): FailingTarget | undefined =>
  mode !== undefined && mode !== UNKNOWN_TARGET_MODE && type !== undefined
    ? { mode, type }
    : undefined;

/** What a failing build's attempts did, the worst first. */
const WORST_FIRST: readonly BuildVerdict[] = ['failed', 'pending', 'recovered'];

/** Of a build as two tests saw it, the one that did worse, with the job either failed in. */
const worseOf = (a: BuildRun, b: BuildRun): BuildRun => {
  const [worse, other] =
    WORST_FIRST.indexOf(verdictOf(a)) <= WORST_FIRST.indexOf(verdictOf(b)) ? [a, b] : [b, a];
  return { ...worse, jobId: worse.jobId ?? other.jobId };
};

/**
 * The failing builds of the broken tests per Scout target, the targets in order of mode. A build
 * that several tests failed in on a target is the one of the test that did worst.
 */
const failuresByTarget = (group: readonly Break[]): TargetFailures[] => {
  const byMode = new Map<string, { target?: FailingTarget; builds: Map<number, BuildRun> }>();
  for (const { setup, failingBuilds } of group) {
    const target = targetOf(setup);
    const entry = byMode.get(target?.mode ?? '') ?? { target, builds: new Map() };
    for (const run of failingBuilds) {
      const seen = entry.builds.get(run.build);
      entry.builds.set(run.build, seen ? worseOf(seen, run) : run);
    }
    byMode.set(target?.mode ?? '', entry);
  }
  return [...byMode.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, { target, builds }]) => ({
      ...(target ? { target } : {}),
      builds: [...builds.values()].sort((a, b) => a.build - b.build),
    }));
};

/** A run of a test: in one build, on one target. */
const runKey = (testId: string, targetMode: string | undefined, build: number): string =>
  [testId, targetMode ?? '', build].join('\n');

/**
 * The errors of the failing builds of the broken tests, the one with the most failed runs first,
 * and how many failed runs have an error on record. A run that failed with two errors, the first
 * try with one and the retry with another, counts for both.
 */
const errorsOf = (
  group: readonly Break[],
  runErrors: readonly RunError[]
): Pick<FailingSuite, 'errors' | 'erroredRuns'> => {
  const failedRuns = new Set(
    group.flatMap(({ candidate, setup, failingBuilds }) =>
      failingBuilds.map((run) => runKey(candidate.testId, setup.targetMode, run.build))
    )
  );
  const errored = new Set<string>();
  const byKey = new Map<string, { runs: Set<string>; newest: RunError; all: RunError[] }>();
  for (const error of runErrors) {
    const run = runKey(error.testId, error.targetMode, error.build);
    if (!failedRuns.has(run)) {
      continue;
    }
    errored.add(run);
    const entry = byKey.get(error.key) ?? { runs: new Set(), newest: error, all: [] };
    entry.runs.add(run);
    entry.all.push(error);
    // the errors come oldest build first: of two at the same time, the later build's is the newest
    if (error.lastAt >= entry.newest.lastAt) {
      entry.newest = error;
    }
    byKey.set(error.key, entry);
  }
  const errors = [...byKey.entries()]
    .sort(([keyA, a], [keyB, b]) => b.runs.size - a.runs.size || keyA.localeCompare(keyB))
    .map(([, { runs, newest, all }]): FailingError => {
      const { message, build, buildUrl, jobId, lastAt } = newest;
      return {
        message,
        runs: runs.size,
        testIds: unique(all.map(({ testId }) => testId)),
        targetModes: unique(
          all.flatMap(({ targetMode }) =>
            targetMode !== undefined && targetMode !== UNKNOWN_TARGET_MODE ? [targetMode] : []
          )
        ).sort((a, b) => a.localeCompare(b)),
        latest: { build, buildUrl, jobId, lastAt },
      };
    });
  return { errors, erroredRuns: errored.size };
};

/**
 * One suite per file and framework, as a break takes a file or a block of it: the title is the
 * describe block when every broken test is in the same one, and the builds are those of the
 * test that broke first. Files with the most broken tests first.
 */
const groupIntoSuites = (
  breaks: readonly Break[],
  runErrors: readonly RunError[]
): FailingSuite[] => {
  const byFile = new Map<string, Break[]>();
  for (const item of breaks) {
    const key = `${item.candidate.framework}\n${item.candidate.filePath}`;
    byFile.set(key, [...(byFile.get(key) ?? []), item]);
  }
  return [...byFile.values()]
    .map((group): FailingSuite => {
      const lead = group.reduce((earliest, item) =>
        item.failingBuilds[0].build < earliest.failingBuilds[0].build ? item : earliest
      );
      const leadTarget = targetOf(lead.setup);
      const titles = unique(group.map((item) => item.suiteTitle));
      const tests = new Map<string, FailingTest>(
        group.map(({ candidate }) => [
          candidate.testId,
          { testId: candidate.testId, title: testLabel(candidate.failure) },
        ])
      );
      return {
        filePath: lead.candidate.filePath,
        framework: lead.candidate.framework,
        suiteTitle: titles.length === 1 ? titles[0] : undefined,
        configPath: lead.setup.configPath,
        configCategory: lead.setup.configCategory,
        owners: unique(group.flatMap(({ candidate }) => ownersOf(candidate.failure))),
        tests: [...tests.values()].sort((a, b) => a.title.localeCompare(b.title)),
        failingBuilds: lead.failingBuilds,
        lastPassingBuild: lead.lastPassingBuild,
        ...(leadTarget ? { leadTarget } : {}),
        failures: failuresByTarget(group),
        ...errorsOf(group, runErrors),
      };
    })
    .sort((a, b) => b.tests.length - a.tests.length || a.filePath.localeCompare(b.filePath));
};

/** A match that means the issue is about the test or the suite; `file` matches only mention it. */
const isAbout = ({ match }: MatchedIssue): boolean => match !== 'file';

const isOpen = ({ issue }: MatchedIssue): boolean => issue.state === 'open';

/**
 * The issue already tracking the suite: one about the suite or its whole file, an open one before
 * a recently closed one, or, failing that and unless they are replaced, the open per-test issue
 * of one of its tests when every test has one. A single test without an issue gets the suite its
 * issue.
 */
const trackingIssue = (
  suite: FailingSuite,
  index: IssueIndex,
  replacing: boolean
): MatchedIssue | undefined => {
  const matches = findMatchingIssues(suite, candidateIssues(suite, index));
  const aboutSuite = matches.find(({ match }) => match === 'suite');
  if (aboutSuite || replacing) {
    return aboutSuite;
  }
  const perTest = suite.tests.map((test) => {
    const single = { ...suite, tests: [test] };
    return findMatchingIssues(single, candidateIssues(single, index)).find(
      (matched) => isAbout(matched) && isOpen(matched)
    );
  });
  return perTest.every((issue) => issue !== undefined) ? perTest[0] : undefined;
};

/**
 * The open `failed-test` issues and those closed in the last `CLOSED_ISSUES_DAYS`, issues closed as
 * duplicates left out: they point at another issue instead of tracking the suite.
 */
const listFailedTestIssues = async (github: GithubApi, now: Date): Promise<GithubIssue[]> => {
  const open = await github.listIssues({ state: 'open', labels: [FAILED_TEST_LABEL] });
  const closed = await github.listIssues({
    state: 'closed',
    labels: [FAILED_TEST_LABEL],
    since: new Date(now.getTime() - CLOSED_ISSUES_DAYS * MS_PER_DAY),
  });
  // an issue closed between the two listings is in both; keep the later, closed, version
  const byNumber = new Map([...open, ...closed].map((issue) => [issue.number, issue]));
  return [...byNumber.values()].filter(({ state_reason: reason }) => reason !== 'duplicate');
};

const describeSuite = ({ filePath, framework }: FailingSuite): string =>
  `${filePath} (${framework})`;

/** `#101 failed, #102 recovered`, the first `LOGGED_BUILDS` failing builds of a break. */
const describeFailingBuilds = (builds: readonly BuildRun[]): string => {
  const named = builds.slice(0, LOGGED_BUILDS).map((run) => `#${run.build} ${verdictOf(run)}`);
  const more = builds.length - named.length;
  return named.join(', ') + (more > 0 ? ` and ${more} more` : '');
};

/**
 * Files a `failed-test` issue for every test file of the job whose tests broke on the pipeline
 * and branch: after passing build after build they failed every attempt of one build and failed
 * in another close by, by the test events of those builds (`findConsistentFailure`). A file an
 * issue is already about gets none: a suite issue, open or recently closed,
 * gets a comment instead, at most once a day per pipeline, branch and run scope, and is reopened;
 * per-test issues get their own failure comments, unless `replacePerTestIssues` closes them as
 * duplicates of the suite's issue, filed regardless. Nor do files beyond `MAX_NEW_ISSUES_PER_JOB`
 * get one, so a job that breaks everything files a few issues, not dozens. The same break is found
 * again by the next failing builds while it lasts, so a check that could not run does not lose it,
 * and the issue it filed then keeps it from being filed twice.
 */
export const reportConsistentFailureIssues = async (
  options: ConsistentFailureIssuesOptions
): Promise<ConsistentFailureIssuesSummary> => {
  const {
    log,
    failures,
    es,
    github,
    repo,
    build,
    replacePerTestIssues,
    jobRetries,
    kibanaCommits = true,
    dryRun,
    now = new Date(),
  } = options;
  const summary: ConsistentFailureIssuesSummary = {
    created: [],
    commented: [],
    tracked: [],
    skipped: [],
    replaced: [],
  };

  const candidates = candidatesOf(failures);
  if (candidates.length === 0) {
    log.info('No failures with a test id to check for a consistent failure');
    return summary;
  }
  log.info(
    `Checking ${candidates.length} failed tests for a consistent failure on ${build.pipeline} ` +
      `${build.branch}, over the last ${HISTORY_DAYS} days of builds` +
      (build.runScope ? ` of the run scope ${build.runScope}` : '')
  );
  const since = new Date(now.getTime() - HISTORY_DAYS * MS_PER_DAY);
  const runs = await fetchRecentRuns(
    es,
    {
      pipeline: build.pipeline,
      branch: build.branch,
      runScope: build.runScope,
      since,
      jobRetries,
    },
    candidates
  );

  const byId = new Map(candidates.map((candidate) => [candidate.testId, candidate]));
  const breaks: Break[] = [];
  for (const { testId, suiteTitle, setup, runs: builds } of runs) {
    const candidate = byId.get(testId);
    if (!candidate) {
      continue;
    }
    const name = `${candidate.filePath} › ${testLabel(candidate.failure)} (${setupLabel(setup)})`;
    const found = findConsistentFailure(
      kibanaCommits ? builds : builds.map((run) => ({ ...run, commit: undefined }))
    );
    if (found) {
      const { failingBuilds, lastPassingBuild } = found;
      log.info(
        `${name}: a break, failing builds: ${describeFailingBuilds(failingBuilds)}` +
          (lastPassingBuild ? `, last passed before in #${lastPassingBuild.build}` : '')
      );
      breaks.push({ candidate, setup, suiteTitle, ...found });
      continue;
    }
    const recent = builds.slice(-LOGGED_BUILDS).map((run) => `#${run.build} ${verdictOf(run)}`);
    log.info(`${name}: not a break, latest builds: ${recent.join(', ')}`);
  }
  if (breaks.length === 0) {
    return summary;
  }
  // What the failing builds failed with, for the issues to show whether every failure is the same
  const runErrors = await fetchRunErrors(
    es,
    { pipeline: build.pipeline, branch: build.branch, runScope: build.runScope, since },
    unique(breaks.map(({ candidate }) => candidate)).map(({ testId, framework }) => ({
      testId,
      framework,
    }))
  );

  const issues = await listFailedTestIssues(github, now);
  const index = indexIssues(issues.map(describeIssue));
  const key = postedAtKey(build);
  /** What posts were recorded under before the run scope was part of the key. */
  const unscopedKey = postedAtKey({ pipeline: build.pipeline, branch: build.branch });

  /**
   * Posts the break on the issue already about the suite, at most once per `POST_INTERVAL_MS` for
   * the build's key while it is open, and reopens it, with the post, if closed. Its state
   * and the time of the last post are read from GitHub as it is now, as other jobs of the build
   * find the same break, and the time is recorded once the comment is posted: a comment that
   * failed isn't taken as posted, and the next build posts it. The break's tests, branch and
   * pipeline are recorded with it, for `/skip`. The per-test issues `replacing` join the body's
   * "Previously tracked in" line, and the post names them, even within `POST_INTERVAL_MS`: they
   * are closed after it, so one still open was never named.
   */
  const postBreak = async (
    suite: FailingSuite,
    issue: GithubIssue,
    replacing: readonly number[]
  ) => {
    const ref = { filePath: suite.filePath, url: issue.html_url };
    const current = await github.getIssue(issue.number);
    const body = current?.body ?? issue.body;
    const postedAt = failingPostedAt(body);
    const last = postedAt[key] ?? postedAt[unscopedKey];
    const reopen = (current?.state ?? issue.state) === 'closed';
    if (
      !reopen &&
      replacing.length === 0 &&
      last &&
      now.getTime() - new Date(last).getTime() < POST_INTERVAL_MS
    ) {
      log.info(
        `Skip, the break on ${key} was posted on #${issue.number} at ${last}: ${describeSuite(
          suite
        )}`
      );
      summary.tracked.push(ref);
      return;
    }
    const newBody = updateIssueMetadata(
      listReplacedIssues(body, replacing),
      {
        ...breakSuiteMetadata(body, suite, build),
        'failing.postedAt': { ...postedAt, [key]: now.toISOString() },
      },
      FLAKY_TEST_SUITE_METADATA_PREFIX
    );
    await github.addIssueComment(
      issue.number,
      withPreviouslyTracked(
        renderFailingSuiteComment(suite, {
          ...build,
          ...(last ? { previousPostAt: new Date(last) } : {}),
        }),
        replacing
      )
    );
    await github.editIssue(issue.number, { body: newBody, ...(reopen ? { state: 'open' } : {}) });
    log.info(
      `${dryRun ? 'Would post' : 'Posted'} the break on #${issue.number}` +
        `${reopen ? ', reopened' : ''}: ${describeSuite(suite)}`
    );
    summary.commented.push({ ...ref, reopened: reopen });
  };

  /** The open per-test issues of the broken tests, by test, when replacing them. */
  const perTestIssuesOf = (suite: FailingSuite): Map<string, GithubIssue[]> =>
    replacePerTestIssues ? replacedIssuesByTest(suite, index) : new Map();

  const closeReplaced = async (
    suiteIssue: { number: number; id: number },
    perTestIssues: readonly GithubIssue[]
  ) => {
    const replaced = await closeReplacedIssues({
      github,
      log,
      dryRun,
      issues: perTestIssues,
      suiteIssue,
    });
    summary.replaced.push(...replaced.map(({ html_url: url }) => url));
  };

  for (const suite of groupIntoSuites(breaks, runErrors)) {
    const perTest = perTestIssuesOf(suite);
    const replacing = distinctIssues([...perTest.values()].flat());
    const tracked = trackingIssue(suite, index, replacePerTestIssues);
    if (tracked?.match === 'suite') {
      await postBreak(
        suite,
        tracked.issue,
        replacing.map(({ number }) => number)
      );
      await closeReplaced(tracked.issue, replacing);
      continue;
    }
    if (tracked) {
      const { issue, match } = tracked;
      log.info(`Skip, #${issue.number} (${match}) is already about it: ${describeSuite(suite)}`);
      summary.tracked.push({ filePath: suite.filePath, url: issue.html_url });
      continue;
    }
    if (summary.created.length >= MAX_NEW_ISSUES_PER_JOB) {
      log.warning(
        `Skip, ${MAX_NEW_ISSUES_PER_JOB} issues already filed by this job, likely a systemic ` +
          `failure: ${describeSuite(suite)}`
      );
      summary.skipped.push(suite.filePath);
      continue;
    }
    const superseded = replacing.map(({ number }) => number);
    const related = findMatchingIssues(suite, candidateIssues(suite, index))
      .filter(isOpen)
      .map(({ issue }) => issue.number)
      .filter((number) => !superseded.includes(number));
    const title = failingSuiteIssueTitle(suite);
    const body = renderFailingSuiteIssueBody(suite, {
      ...build,
      relatedIssues: related,
      previousIssues: new Map(
        [...perTest].map(([testId, testIssues]) => [testId, testIssues.map(({ number }) => number)])
      ),
      postedAt: now,
    });
    const created = await github.createIssue(title, body, issueLabels(suite, repo));
    log.info(
      `${dryRun ? 'Would create' : 'Created'} ${created.html_url} "${title}" for ` +
        `${plural(suite.tests.length, 'test')} in ${describeSuite(suite)}`
    );
    summary.created.push({ filePath: suite.filePath, url: created.html_url });
    await closeReplaced(created, replacing);
  }
  return summary;
};
