/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The suite runs every fixture inside ONE `evaluate()` test. The experiment is pinned to
 * `concurrency: 1` and wall time scales linearly with fixture count x repetitions.
 *
 * A budget smaller than that product does not "flake" — it kills every attempt with
 * `Test timeout of Nms exceeded` no matter how good the model is, and the run reports a model
 * failure that is really a config bug. Growing the fixture list without growing the budget is
 * exactly how that happens, so assert the relationship instead of trusting a hand-tuned number.
 *
 * The diagnose step lives in tuning_review.yaml and the worker fans out one review per
 * rule. Prompt-shape assertions are derived from the prompt text.
 */
const SECONDS_PER_FIXTURE = 233; // measured: 6 fixtures ran 1396s wall on one stack

const read = (relativePath: string) => readFileSync(join(__dirname, '..', relativePath), 'utf8');

const REVIEW_YAML =
  '../../../../../../src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero/rule_tuning/tuning_review.yaml';
const WORKER_YAML =
  '../../../../../../src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero/rule_tuning/tuning_sweep.yaml';

const readReview = () => readFileSync(join(__dirname, REVIEW_YAML), 'utf8');
const readWorker = () => readFileSync(join(__dirname, WORKER_YAML), 'utf8');

const countFixtures = () => {
  const spec = read('evals/rule_tuning_decision.spec.ts');
  const ids = spec.match(/^ {4}id: '/gm) ?? [];
  return ids.length;
};

const configuredTimeoutMs = () => {
  const config = read('playwright.config.ts');
  const match = config.match(/timeout:\s*([\d\s*_]+?),/);
  if (!match) throw new Error('playwright.config.ts no longer declares a `timeout`');
  return match[1]
    .replace(/_/g, '')
    .split('*')
    .map((factor) => Number(factor.trim()))
    .reduce((product, factor) => product * factor, 1);
};

const configuredRepetitions = () => {
  const config = read('playwright.config.ts');
  const match = config.match(/repetitions:\s*(\d+)/);
  if (!match) throw new Error('playwright.config.ts no longer declares `repetitions`');
  return Number(match[1]);
};

const labelCounts = () => {
  const spec = read('evals/rule_tuning_decision.spec.ts');
  const labels = [...spec.matchAll(/^ {4}expected: '([a-z_]+)'/gm)].map((m) => m[1]);
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return counts;
};

// Playwright throws when it is evaluated twice, and each config load uses a fresh module registry.
let mockPlaywright: unknown;
jest.mock('@playwright/test', () => (mockPlaywright ??= jest.requireActual('@playwright/test')));

describe('rule-tuning eval budget', () => {
  it('gives the single evaluate() test enough wall clock for every fixture and repetition', () => {
    const fixtures = countFixtures();
    const repetitions = configuredRepetitions();
    // Post-split a fixture also runs a backtest preview pair before the gate; the
    // measured per-fixture seconds is retained until the first live-stack run
    // re-measures it.
    const requiredMs = fixtures * repetitions * SECONDS_PER_FIXTURE * 1000;

    expect(fixtures).toBeGreaterThan(0);
    // Headroom for diagnoses that run into their step timeout.
    expect(configuredTimeoutMs() - requiredMs).toBeGreaterThanOrEqual(20 * 60_000);
  });

  const loadConfigOnCi = (globalTimeoutSeconds?: string) => {
    // The config builds one project per connector, so it needs one to resolve.
    const connectors = { c1: { name: 'C1', actionTypeId: '.gen-ai', config: {}, secrets: {} } };
    const env = {
      CI: 'true',
      EVAL_CONNECTOR_ID: 'c1',
      KIBANA_TESTING_AI_CONNECTORS: Buffer.from(JSON.stringify(connectors)).toString('base64'),
    };
    const keys = [...Object.keys(env), 'PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS'];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    delete process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS;
    if (globalTimeoutSeconds) {
      process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS = globalTimeoutSeconds;
    }
    let config: { retries?: number; globalTimeout?: number } = {};
    try {
      jest.isolateModules(() => {
        // A lone default export can be transpiled to `module.exports` itself.
        const loaded = jest.requireActual('../playwright.config');
        config = loaded.default ?? loaded;
      });
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    return config;
  };

  it('does not let Playwright repeat the hours-long test on CI', () => {
    expect(loadConfigOnCi().retries).toBe(0);
  });

  it('does not let the CI run deadline cut the hours-long test off', () => {
    expect(loadConfigOnCi().globalTimeout).toBe(0);
  });

  it('keeps a run deadline that was set explicitly', () => {
    expect(loadConfigOnCi('600').globalTimeout).toBe(600_000);
  });

  it('fits the test timeout, the reserve and stack setup inside the CI step', () => {
    const suites = JSON.parse(
      readFileSync(
        join(__dirname, '../../../../../../.buildkite/pipelines/evals/evals.suites.json'),
        'utf8'
      )
    );
    const { stepTimeoutInMinutes } = suites.suites.find(
      ({ id }: { id: string }) => id === 'detection-watch-rule-tuning'
    );
    // Allowances for what the step does around the test: stack boot before, upload after.
    const setupMinutes = 30;
    const reserveMinutes = 10;
    // The step also runs the trace reachability probe and both approval tests.
    const probeAndApprovalMinutes = 12;
    const stepMinutes =
      configuredTimeoutMs() / 60_000 + reserveMinutes + setupMinutes + probeAndApprovalMinutes;
    expect(stepMinutes).toBeLessThanOrEqual(stepTimeoutInMinutes);
  });

  it('keeps the fixture count at or above the n=30 threshold for a rankable result', () => {
    expect(countFixtures()).toBeGreaterThanOrEqual(30);
  });

  it('states the smallest accuracy gap the fixture count can actually resolve', () => {
    const n = countFixtures();
    const twoSidedExactP = (wins: number, discordant: number) => {
      let tail = 0;
      for (let k = wins; k <= discordant; k++) {
        let coefficient = 1;
        for (let j = 0; j < k; j++) coefficient = (coefficient * (discordant - j)) / (j + 1);
        tail += coefficient;
      }
      return (tail / 2 ** discordant) * 2;
    };
    const discordant = 12;
    let winsNeeded = discordant;
    for (let w = Math.floor(discordant / 2) + 1; w <= discordant; w++) {
      if (twoSidedExactP(w, discordant) < 0.05) {
        winsNeeded = w;
        break;
      }
    }
    const minDetectableGap = (winsNeeded - (discordant - winsNeeded)) / n;
    expect(minDetectableGap).toBeGreaterThan(0.1);
    expect(minDetectableGap).toBeLessThanOrEqual(0.35);
  });

  it('keeps the majority class small enough that a constant answer cannot look competent', () => {
    // `exception` holds 17/39 = 0.436, under the 0.5 guard. If a live-stack run
    // shows the true distribution skews further, rebalance the fixtures; do not raise the guard.
    const counts = labelCounts();
    const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
    const majority = Math.max(...counts.values());

    expect(total).toBeGreaterThan(0);
    expect(majority / total).toBeLessThanOrEqual(0.5);
  });

  it('keeps the worker fan-out able to open every gate at once', () => {
    // Per-rule gates must be able to be pending at once. `run_reviews` starts each review
    // with `workflow.executeAsync` and no fan-out cap, so a waiting `workflow.execute` or a
    // `concurrency.max` below max_rules_per_sweep would serialize reviews silently.
    const worker = readWorker();
    const maxRules = Number(worker.match(/max_rules_per_sweep:\s*(\d+)/)?.[1]);
    const runReviewsStart = worker.indexOf('- name: run_reviews');
    expect(runReviewsStart).toBeGreaterThan(-1);
    const runReviews = worker.slice(runReviewsStart);
    expect(runReviews).toMatch(/- name: run_review\n\s+type: workflow\.executeAsync\n/);

    const header = runReviews.slice(0, runReviews.indexOf('steps:'));
    const maxBranches = header.match(/max:\s*(\d+)/)?.[1];
    expect(maxRules).toBeGreaterThan(0);
    if (maxBranches !== undefined) {
      expect(Number(maxBranches)).toBeGreaterThanOrEqual(maxRules);
    }
  });

  it('keeps the review gate the only 72h clock (no branch timeout can cancel a parked gate)', () => {
    // The anti-double-diagnosis
    // guarantee is structural (per-rule concurrency key + reviewed_tag written
    // post-gate). What must NOT regress: a timeout on the worker's parallel branch
    // would abort branches and cancel parked review children mid-approval.
    const worker = readWorker();
    const runReviews = worker.slice(worker.indexOf('- name: run_reviews'));
    const branch = runReviews.slice(0, runReviews.indexOf('- name: summarize_decisions'));
    expect(branch).not.toMatch(/^\s*(branch-)?timeout:/m);
  });

  it('leaves the investigate-rule skill registered in the diagnose prompt', () => {
    // The review deliberately delegates the
    // investigation to skill://investigate-rule. Pin its presence so removing it is a
    // deliberate change (the fixture labels were derived against this prompt).
    const review = readReview();
    const diagnose = review.slice(review.indexOf('- name: diagnose_rule'));
    const message = diagnose.slice(0, diagnose.indexOf('schema:'));
    expect(message).toMatch(/skill:\/\/investigate-rule/);
  });

  it('gives the agent the rule fields it must ground each change_type in', () => {
    const review = readReview();
    const diagnose = review.slice(review.indexOf('- name: diagnose_rule'));
    const message = diagnose.slice(0, diagnose.indexOf('schema:'));

    // The post-split prompt grounds the query recommendation in the rule's type and
    // language rather than interpolating the query/risk fields directly.
    expect(message).toMatch(/steps\.fetch_rule\.output\.type/);
    expect(message).toMatch(/steps\.fetch_rule\.output\.language/);
  });

  it('spells out criteria for every branch it can emit', () => {
    const review = readReview();
    const diagnose = review.slice(review.indexOf('- name: diagnose_rule'));
    const message = diagnose.slice(0, diagnose.indexOf('schema:'));
    const schema = diagnose.slice(diagnose.indexOf('schema:'));

    // The branch set is the `const:` values of the root oneOf, not a flat
    // `change_type` enum.
    const branches = [...schema.matchAll(/const:\s*([a-z_]+)/g)].map((match) => match[1]);
    if (branches.length === 0) {
      throw new Error('tuning_review.yaml no longer declares oneOf branch consts');
    }

    // The merged prompt names each branch in its guidance sentences (it no
    // longer uses the `label — description` bullet form). Each label must appear,
    // so a branch that is emittable but undescribed is a visible diff.
    for (const label of branches) {
      expect(message).toMatch(new RegExp(label));
    }
  });
});
