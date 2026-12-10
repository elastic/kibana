/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { parseRegressionReportConfig } from './regression_verdict';

/**
 * The CI job feeds each suite's `regressionReportGates` from the PR checkout straight
 * into the compare CLI, so a malformed hand edit would otherwise surface only as
 * "comparison unavailable" on later PR runs. Parsing every suite's gates here turns
 * that into a test failure on the PR that made the edit. The `.buildkite` workspace
 * cannot import this parser, which is why the check lives on this side.
 */
describe('evals.suites.json regressionReportGates', () => {
  const suites = (
    JSON.parse(
      Fs.readFileSync(Path.join(REPO_ROOT, '.buildkite/pipelines/evals/evals.suites.json'), 'utf-8')
    ) as { suites: Array<{ id: string; regressionReportGates?: unknown }> }
  ).suites;

  const suitesWithGates = suites.filter((suite) => suite.regressionReportGates !== undefined);

  it('covers at least one suite, so the per-suite checks cannot pass vacuously', () => {
    expect(suitesWithGates.map(({ id }) => id)).toContain('agent-builder-regression');
  });

  it.each(suitesWithGates.map((suite) => [suite.id, suite.regressionReportGates] as const))(
    'parses the gates of suite "%s" with the CLI parser',
    (_suiteId, gates) => {
      expect(() => parseRegressionReportConfig(JSON.stringify(gates))).not.toThrow();
    }
  );
});
