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
    response: { cases: [], reader: { max_queries: 40, started: 0, skipped: 0 } },
  },
};

describe('ResultCard', () => {
  // A closed accordion keeps its children mounted, so a large response would be highlighted on
  // every load and slow the page down.
  it('builds the raw response only once it is opened', () => {
    render(<ResultCard result={casesResult} />);

    expect(screen.queryByText(/"max_queries": 40/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Raw response'));

    expect(screen.getByText(/"max_queries": 40/)).toBeInTheDocument();
  });
});
