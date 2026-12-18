/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvestigationFailure } from './run_outcome';

describe('getInvestigationFailure', () => {
  it.each([
    [
      'the latest run did not fail',
      { metadata: { status: 'open' as const }, summary: 'x' },
      undefined,
    ],
    [
      'it failed before recording anything',
      { last_run_status: 'failed' as const, metadata: { status: 'open' as const } },
      'failed',
    ],
    [
      'it recorded only blank text',
      {
        last_run_status: 'timed_out' as const,
        metadata: { status: 'open' as const, summary: '  ' },
      },
      'failed',
    ],
    [
      'it recorded a summary',
      {
        last_run_status: 'timed_out' as const,
        metadata: { status: 'open' as const, summary: 'Spike' },
      },
      'incomplete',
    ],
    [
      'it left a proposal waiting for a decision',
      {
        last_run_status: 'timed_out' as const,
        metadata: { status: 'open' as const },
        pending_proposal_count: 1,
      },
      'incomplete',
    ],
    [
      'it recorded an impact',
      {
        last_run_status: 'cancelled' as const,
        metadata: { status: 'open' as const },
        impact: { entities: [] },
      },
      'incomplete',
    ],
  ])('when %s', (_, input, expected) => {
    expect(getInvestigationFailure(input as Parameters<typeof getInvestigationFailure>[0])).toBe(
      expected
    );
  });
});
