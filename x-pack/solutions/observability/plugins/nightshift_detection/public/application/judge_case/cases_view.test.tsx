/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { JudgeCaseReplayResponse } from '../../../common/judge_case_replay';
import type {
  CaseDiagnostics,
  JudgeCase,
} from '../../../server/lib/judge_case/judge_case_types';
import { CasesView } from './cases_view';

const READER = { max_queries: 40, started: 2, skipped: 0 };

const diagnostics: CaseDiagnostics = {
  budget: { max_evidence_chars: 60_000, evidence_chars: 1_200, over_budget: false },
  omitted: { candidates: 1, members: 2, reasons: 1 },
  skipped_evidence: { query_cap: 2, case_budget: 1 },
};

const judgeCase = {
  kind: 'new_event',
  evidence: [],
  signal: { status: 'breached' },
} as unknown as JudgeCase;

const noDataCase = { ...judgeCase, signal: { status: 'no_data' } } as unknown as JudgeCase;

describe('CasesView', () => {
  it('shows each case with its title, age, status counts and size, and the failed one with its error', () => {
    const result: JudgeCaseReplayResponse = {
      reader: READER,
      cases: [
        {
          group_hash: 'a',
          bucket_start: 1,
          title: 'Checkout errors',
          age_minutes: 42,
          case: judgeCase,
          diagnostics,
          evidence_status: { found: 1, empty: 2, error: 0, skipped: 0 },
          size_chars: 3_456,
        },
        { group_hash: 'b', bucket_start: 2, title: 'Cart errors', age_minutes: 7, error: 'boom' },
      ],
    };

    render(<CasesView result={result} />);

    expect(screen.getByText('Checkout errors')).toBeInTheDocument();
    expect(screen.getByText(/42 min old/)).toBeInTheDocument();
    expect(screen.getByText('empty 2')).toBeInTheDocument();
    expect(screen.getByText(/3456 chars/)).toBeInTheDocument();
    expect(screen.getByText('Cart errors')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    expect(screen.getByText(/Evidence is read with your own access/)).toBeInTheDocument();
    expect(screen.getByText(/omitted 4 · evidence skipped 3/)).toBeInTheDocument();
    expect(screen.queryByText('no_data')).not.toBeInTheDocument();
  });

  it('shows a no_data badge for a no_data signal and "age unknown" without an age', () => {
    render(
      <CasesView
        result={{
          reader: READER,
          cases: [
            {
              group_hash: 'c',
              bucket_start: 3,
              title: 'Quiet service',
              case: noDataCase,
              diagnostics,
              evidence_status: { found: 0, empty: 0, error: 0, skipped: 0 },
              size_chars: 100,
            },
          ],
        }}
      />
    );

    expect(screen.getByText('no_data')).toBeInTheDocument();
    expect(screen.getByText(/age unknown/)).toBeInTheDocument();
  });

  it('says so when the space has no signals', () => {
    render(<CasesView result={{ cases: [], reader: READER }} />);

    expect(screen.getByText('The space has no stored signals.')).toBeInTheDocument();
  });
});
