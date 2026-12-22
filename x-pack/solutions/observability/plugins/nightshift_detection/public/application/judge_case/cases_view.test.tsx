/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { JoinReplayOutcome, JudgeCaseReplayResponse } from '../../../common/judge_case_replay';
import type { CaseDiagnostics, JudgeCase } from '../../../server/lib/judge_case/judge_case_types';
import { CasesView } from './cases_view';

const READER = { max_queries: 40, started: 2, skipped: 0 };

const diagnostics: CaseDiagnostics = {
  budget: { max_evidence_chars: 60_000, evidence_chars: 1_200, over_budget: false },
  omitted: { candidates: 1, members: 2, reasons: 1 },
  skipped_evidence: { query_cap: 2, case_budget: 1 },
};

const signalView = {
  status: 'breached',
  details: {},
  measure: { unit: 'count' },
  window: { from: '2026-12-14T16:02:00.000Z', to: '2026-12-14T16:03:00.000Z' },
};

const judgeCase = {
  kind: 'new_event',
  evidence: [],
  signal: signalView,
} as unknown as JudgeCase;

const noDataCase = {
  ...judgeCase,
  signal: { ...signalView, status: 'no_data' },
} as unknown as JudgeCase;

const caseOfCheck = ({
  check,
  value,
  meaning,
}: {
  check: string;
  value: number;
  meaning: string;
}): JudgeCase =>
  ({
    ...judgeCase,
    signal: { ...signalView, details: { check }, measure: { unit: 'count', value, meaning } },
  }) as unknown as JudgeCase;

/** Opens the details of the case row at `index`. */
const openRow = (index = 0) =>
  fireEvent.click(screen.getAllByTestId('nightshiftDetectionInspectorCaseToggle')[index]);

describe('CasesView', () => {
  it('shows a row per case with age, evidence and size, and a failed case with its error', () => {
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
    expect(screen.getByText('42 min')).toBeInTheDocument();
    expect(screen.getByText('1 found, 2 empty')).toBeInTheDocument();
    expect(screen.getByText('3456 chars')).toBeInTheDocument();
    expect(screen.getByText('Cart errors')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    expect(screen.getByText(/Evidence is read with your own access/)).toBeInTheDocument();
    expect(screen.queryByText(/no_data/)).not.toBeInTheDocument();
    expect(screen.queryByText(/omitted 4/)).not.toBeInTheDocument();
    openRow(0);
    expect(screen.getByTestId('nightshiftDetectionInspectorCaseSize')).toHaveTextContent(
      'omitted 4 · evidence skipped 3'
    );
  });

  it('marks a no_data signal in its title and shows "unknown" without an age', () => {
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

    expect(screen.getByText('Quiet service · no_data')).toBeInTheDocument();
    expect(screen.getByText('unknown')).toBeInTheDocument();
  });

  it('shows dependency coverage in the row and the graph when it opens', () => {
    render(
      <CasesView
        result={{
          reader: READER,
          cases: [
            {
              group_hash: 'd',
              bucket_start: 4,
              title: 'Checkout errors',
              case: judgeCase,
              diagnostics,
              evidence_status: { found: 0, empty: 0, error: 0, skipped: 0 },
              size_chars: 100,
              dependencies: {
                root: 'checkout',
                coverage: 'partial',
                reason: 'truncated',
                edges: [
                  {
                    source: 'checkout',
                    target: 'db',
                    kind: 'ki',
                    corroborated: false,
                    observed_at: 1,
                    direction: 'downstream',
                  },
                  {
                    source: 'edge',
                    target: 'checkout',
                    kind: 'ki',
                    corroborated: false,
                    observed_at: 1,
                    direction: 'upstream',
                  },
                ],
              },
            },
          ],
        }}
      />
    );

    expect(screen.getByText('partial (truncated) · 2 edges')).toBeInTheDocument();
    openRow();
    expect(
      screen.getByTestId('nightshiftDetectionInspectorCaseDependenciesRoot')
    ).toHaveTextContent('checkout');
    expect(screen.getByTestId('nightshiftDetectionInspectorCaseDownstream')).toHaveTextContent(
      'checkout → db'
    );
    expect(screen.getByTestId('nightshiftDetectionInspectorCaseUpstream')).toHaveTextContent(
      'edge → checkout'
    );
    expect(
      screen.getByTestId('nightshiftDetectionInspectorCaseDependenciesJson')
    ).toHaveTextContent('"root": "checkout"');
  });

  it('explains a service with no edge, and omits edges for a signal without dependencies', () => {
    const entry = {
      bucket_start: 5,
      title: 'Cart errors',
      case: judgeCase,
      diagnostics,
      evidence_status: { found: 0, empty: 0, error: 0, skipped: 0 },
      size_chars: 100,
    };
    render(
      <CasesView
        result={{
          reader: READER,
          cases: [
            {
              ...entry,
              group_hash: 'e',
              dependencies: { root: 'cart', coverage: 'complete', edges: [], in_topology: true },
            },
            { ...entry, group_hash: 'f', title: 'Other' },
          ],
        }}
      />
    );

    expect(screen.getByText('complete · 0 edges')).toBeInTheDocument();
    expect(screen.getAllByText(/ edges$/)).toHaveLength(1);
    openRow(0);
    expect(screen.getByText('No dependency')).toBeInTheDocument();
    expect(screen.getByText('Nothing depends on it')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftDetectionInspectorCaseNoEdge')).toHaveTextContent(
      'No edge in the KI topology. Unproven, not "no dependencies".'
    );
  });

  it('shows the signal, series and identity outcome of the case', () => {
    render(
      <CasesView
        result={{
          reader: READER,
          cases: [
            {
              group_hash: 'g',
              bucket_start: 6,
              title: 'Ledger rejections',
              case: judgeCase,
              diagnostics,
              evidence_status: { found: 1, empty: 0, error: 0, skipped: 0 },
              size_chars: 100,
              identity: {
                series: {
                  group_hash: 'g',
                  strategy: 'known_failures',
                  source_id: 'src-1',
                  fingerprint: 'fp-1',
                  status: 'breached',
                  role: 'primary',
                  value: 4,
                },
                result: { outcome: 'none', reason: 'no_owner' },
              },
            },
          ],
        }}
      />
    );

    openRow();
    expect(screen.getByText('breached · primary · value 4')).toBeInTheDocument();
    expect(screen.getByText('fp-1')).toBeInTheDocument();
    expect(screen.getByText('src-1')).toBeInTheDocument();
    const identityLine = screen.getByTestId('nightshiftDetectionInspectorCaseIdentity');
    expect(identityLine).toHaveTextContent('none (no_owner)');
    expect(identityLine).toHaveTextContent(`case ${judgeCase.kind}`);
  });

  it('shows the joins what-if: the candidates first, and why each other signal is not one', () => {
    const entry = {
      group_hash: 'h',
      bucket_start: 7,
      title: 'Checkout errors',
      case: judgeCase,
      diagnostics,
      evidence_status: { found: 0, empty: 0, error: 0, skipped: 0 },
      size_chars: 100,
    };
    const standIn = (title: string, outcome: JoinReplayOutcome, comparison?: 'above_normal') => ({
      group_hash: `series-${title}`,
      title,
      strategy: 'known_failures',
      entity: { type: 'service', name: title.toLowerCase() },
      source_id: 'src-1',
      ...(comparison ? { comparison } : {}),
      outcome,
    });
    render(
      <CasesView
        result={{
          reader: READER,
          cases: [
            {
              ...entry,
              joins: {
                topology: {
                  status: 'read',
                  coverage: 'partial',
                  reason: 'stale',
                  in_topology: false,
                },
                debug_decision: {
                  decision: 'ask',
                  rule: 'uncertain',
                  candidates: [
                    {
                      event_id: 'series-Payments',
                      relation: 'ki_edge',
                      via: 'payments',
                      minutes_apart: 10,
                      score: 4,
                      reasons: [],
                    },
                  ],
                  omitted: 0,
                },
                debug_decision_settings: {
                  deterministic_accept: false,
                  accept_relations: ['same_entity'],
                  max_ask_candidates: 3,
                },
                stand_ins: [
                  standIn(
                    'Payments',
                    {
                      kind: 'candidate',
                      relation: 'ki_edge',
                      via: 'payments',
                      minutes_apart: 10,
                      reason: 'checkout depends on payments, a service of the event.',
                    },
                    'above_normal'
                  ),
                  standIn('Search', {
                    kind: 'outside_window',
                    relation: 'ki_edge',
                    via: 'search',
                    minutes_apart: 45,
                    window_minutes: 30,
                  }),
                  standIn('Inventory', { kind: 'no_relation' }),
                  standIn('Cart', { kind: 'other_source' }),
                ],
              },
            },
            {
              ...entry,
              group_hash: 'i',
              title: 'Recovered',
              joins: { skipped: 'It is recovered.' },
            },
          ],
        }}
      />
    );

    openRow(0);
    const table = screen.getByTestId('nightshiftDetectionInspectorCaseJoinsTable');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    ['Payments', 'Search', 'Inventory', 'Cart'].forEach((title, index) => {
      expect(rows[index]).toHaveTextContent(title);
    });
    expect(screen.getByTestId('nightshiftDetectionInspectorCaseJoinsDecision')).toHaveTextContent(
      'With the settings of this replay (no relation joins on its own), join scoring would ask the judge about 1 candidate, because no candidate has an accepted relation'
    );
    expect(
      within(rows[0]).getByTestId('nightshiftDetectionInspectorCaseJoinsRole')
    ).toHaveTextContent('Sent to judge');
    expect(within(rows[1]).queryByTestId('nightshiftDetectionInspectorCaseJoinsRole')).toBeNull();
    openRow(1);
    expect(screen.getByTestId('nightshiftDetectionInspectorCaseJoinsSkipped')).toHaveTextContent(
      'It is recovered.'
    );
  });

  it('tells two cases of one title apart by their check, measure and minute', () => {
    const base = {
      bucket_start: 1,
      title: 'Error-Level Log Events',
      age_minutes: 5,
      diagnostics,
      evidence_status: { found: 1, empty: 0, error: 0, skipped: 0 },
      size_chars: 1_000,
    };
    render(
      <CasesView
        result={{
          reader: READER,
          cases: [
            {
              ...base,
              group_hash: 'a',
              case: caseOfCheck({
                check: 'unusual_minute',
                value: 8162,
                meaning: 'matches in the minute',
              }),
            },
            {
              ...base,
              group_hash: 'b',
              case: caseOfCheck({
                check: 'lasting_rise',
                value: 7524,
                meaning: 'median matches per minute over the last 15 minutes',
              }),
            },
          ],
        }}
      />
    );

    const [first, second] = screen.getAllByTestId('nightshiftDetectionCaseCheck');
    expect(first).toHaveTextContent(
      'unusual minute · 8,162 matches in the minute · until 16:03:00Z'
    );
    expect(second).toHaveTextContent(
      'lasting rise · 7,524 median matches per minute over the last 15 minutes · until 16:03:00Z'
    );
  });

  it('says so when the space has no signals', () => {
    render(<CasesView result={{ cases: [], reader: READER }} />);

    expect(screen.getByText('The space has no stored signals.')).toBeInTheDocument();
  });
});
