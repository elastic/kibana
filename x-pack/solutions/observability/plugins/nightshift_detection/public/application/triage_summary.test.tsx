/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { TriageSummary } from './triage_summary';
import type { TriageSummaryProps } from './triage_summary';

const props: TriageSummaryProps = {
  publishedSignals: 3,
  waiting: 0,
  outcomes: { new_event: 2, no_change: 1 },
  events: { opened: 2, changed: 0, closed: 0 },
  judge: { calls: 1, template_fallbacks: 1 },
};

describe('TriageSummary', () => {
  it('shows what triage decided and published', () => {
    render(<TriageSummary {...props} />);

    expect(screen.getByText('3 signals published')).toBeInTheDocument();
    expect(screen.getByText('Outcomes: new_event 2, no_change 1')).toBeInTheDocument();
    expect(screen.getByText('Events: 2 opened, 0 changed, 0 closed')).toBeInTheDocument();
    expect(screen.getByText('Triager: 1 call(s), 1 template fallback(s)')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftDetectionInspectorTriageWaiting')).toBeNull();
  });

  it('says how many queue entries were left for the next run', () => {
    render(<TriageSummary {...props} waiting={2} stopped="deadline" />);

    expect(screen.getByTestId('nightshiftDetectionInspectorTriageWaiting')).toHaveTextContent(
      '2 queue entries left for the next run after a write conflict'
    );
    expect(screen.getByText('Triage stopped at the tick deadline')).toBeInTheDocument();
  });
});
