/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadBuildkiteJson } from './load_buildkite_json.ts';

export interface PrSkipRules {
  /** A change set made only of these paths needs no CI. */
  skippable: RegExp[];
  /** A change to any of these paths needs CI even when the rest is skippable. */
  required: RegExp[];
}

/** Reads the `kibana-pull-request` skip lists from `pull_requests.json`; throws when missing. */
export const getPrSkipRules = (): PrSkipRules => {
  const job = loadBuildkiteJson<typeof import('../pull_requests.json')>(
    'pull_requests.json'
  ).jobs.find(({ pipelineSlug }) => pipelineSlug === 'kibana-pull-request');

  if (!job) {
    throw new Error(`'kibana-pull-request' pipeline not found in .buildkite/pull_requests.json`);
  }

  const { skip_ci_on_only_changed: skippable, always_require_ci_on_changed: required } = job;

  if (!skippable || !required) {
    throw new Error(
      `'kibana-pull-request' in .buildkite/pull_requests.json needs skip_ci_on_only_changed and always_require_ci_on_changed`
    );
  }

  return {
    skippable: skippable.map((pattern) => new RegExp(pattern, 'i')),
    required: required.map((pattern) => new RegExp(pattern, 'i')),
  };
};
