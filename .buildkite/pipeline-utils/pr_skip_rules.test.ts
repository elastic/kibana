/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadBuildkiteJson } from './load_buildkite_json.ts';
import { getPrSkipRules } from './pr_skip_rules.ts';

jest.mock('./load_buildkite_json.ts', () => ({ loadBuildkiteJson: jest.fn() }));

const mockLoad = jest.mocked(loadBuildkiteJson);

const withJobs = (jobs: object[]) => mockLoad.mockReturnValue({ jobs });

describe('getPrSkipRules', () => {
  it('compiles the kibana-pull-request lists case-insensitively', () => {
    withJobs([
      {
        pipelineSlug: 'other',
        skip_ci_on_only_changed: ['^other/'],
        always_require_ci_on_changed: [],
      },
      {
        pipelineSlug: 'kibana-pull-request',
        skip_ci_on_only_changed: ['^docs/'],
        always_require_ci_on_changed: ['^\\.github/CODEOWNERS$'],
      },
    ]);

    const { skippable, required } = getPrSkipRules();

    expect(skippable).toEqual([/^docs\//i]);
    expect(required).toEqual([/^\.github\/CODEOWNERS$/i]);
    expect(skippable[0].test('DOCS/readme')).toBe(true);
  });

  it('throws when the job is missing', () => {
    withJobs([{ pipelineSlug: 'other' }]);

    expect(() => getPrSkipRules()).toThrow(/'kibana-pull-request' pipeline not found/);
  });

  it('throws when a list is missing', () => {
    withJobs([{ pipelineSlug: 'kibana-pull-request', skip_ci_on_only_changed: [] }]);

    expect(() => getPrSkipRules()).toThrow(/needs skip_ci_on_only_changed/);
  });
});
