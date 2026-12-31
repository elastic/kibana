/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ResultCard } from './result_card';
import type { ActionResult } from './result_card';

const casesResult: ActionResult = {
  key: 1,
  label: 'Cases',
  startedAt: '2026-12-14T16:00:00.000Z',
  durationMs: 10,
  ok: true,
  outcome: {
    view: 'cases',
    response: { cases: [] },
  },
};

describe('ResultCard', () => {
  it('shows sequential outcomes and final event membership', () => {
    render(
      <ResultCard
        result={{
          ...casesResult,
          label: 'Triage dry run',
          outcome: {
            view: 'sequentialTriage',
            response: {
              mode: 'triager',
              calls: 2,
              signals: [
                {
                  caseId: 'signal-1',
                  title: 'Checkout errors',
                  bucketStart: 0,
                  comparison: 'not_compared',
                  decision: 'new_event',
                  triage: {
                    comparison: 'not_compared',
                    outcome: 'new_event',
                    event_id: 'event-1',
                    outcome_reason: 'agent_error',
                  },
                  triagerResult: {
                    caseId: 'signal-1',
                    severity: 'medium',
                    reason: 'agent_error',
                    template: { title: 'Checkout errors', summary: 'Template', severity: 'medium' },
                  },
                },
                {
                  caseId: 'signal-2',
                  title: 'Payment errors',
                  bucketStart: 60_000,
                  comparison: 'above_normal',
                  decision: 'join',
                  triage: { comparison: 'above_normal', outcome: 'joined', event_id: 'event-1' },
                },
              ],
              events: [
                {
                  id: 'event-1',
                  title: 'Checkout outage',
                  members: ['Checkout errors', 'Payment errors'],
                },
              ],
              activity: [
                {
                  step: 'triager',
                  action: 'call',
                  message: 'Triager call failed',
                  batch: {
                    caseIds: ['signal-1'],
                    status: 'error',
                    groundingFailure: 'plan_mismatch',
                    elapsedMs: 200,
                  },
                },
              ],
            },
          },
        }}
      />
    );

    expect(screen.getByText('joined')).toBeInTheDocument();
    expect(screen.getByText('Template fallback')).toBeInTheDocument();
    expect(screen.getByText('Evidence plan mismatch')).toBeInTheDocument();
    expect(screen.getByText('Checkout errors, Payment errors')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Raw response'));
    expect(screen.getByText(/"groundingFailure": "plan_mismatch"/)).toBeInTheDocument();
  });

  it('builds the raw response only once it is opened', () => {
    render(<ResultCard result={casesResult} />);

    expect(screen.queryByText(/"cases": \[\]/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Raw response'));

    expect(screen.getByText(/"cases": \[\]/)).toBeInTheDocument();
  });

  it('distinguishes configured templates from triager fallbacks', () => {
    render(
      <ResultCard
        result={{
          ...casesResult,
          outcome: {
            view: 'sequentialTriage',
            response: {
              mode: 'template',
              calls: 0,
              signals: [
                {
                  caseId: 'signal-1',
                  title: 'Checkout errors',
                  bucketStart: 0,
                  decision: 'new_event',
                  triagerResult: {
                    caseId: 'signal-1',
                    severity: 'medium',
                    reason: 'mode',
                    template: { title: 'Checkout errors', summary: 'Template', severity: 'medium' },
                  },
                },
              ],
              events: [],
              activity: [],
            },
          },
        }}
      />
    );

    expect(screen.getByText('Configured template')).toBeInTheDocument();
    expect(screen.queryByText(/template fallback/i)).not.toBeInTheDocument();
  });
});
