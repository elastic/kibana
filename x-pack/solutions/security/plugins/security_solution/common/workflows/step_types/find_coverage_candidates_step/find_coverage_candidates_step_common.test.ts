/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findCoverageCandidatesInputSchema } from './find_coverage_candidates_step_common';

describe('findCoverageCandidatesInputSchema', () => {
  // Models often write the name after the id; failing the step on it would skip the check.
  it('accepts a technique with its name after the id', () => {
    expect(
      findCoverageCandidatesInputSchema.safeParse({
        techniques: ['T1562.001 Impair Defenses: Disable or Modify Tools'],
      }).success
    ).toBe(true);
  });

  it('rejects an unbounded technique', () => {
    expect(
      findCoverageCandidatesInputSchema.safeParse({ techniques: ['T'.repeat(201)] }).success
    ).toBe(false);
  });
});
