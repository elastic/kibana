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

const reconcileResult: ActionResult = {
  key: 1,
  label: 'Reconcile rules',
  startedAt: '2026-12-14T16:00:00.000Z',
  durationMs: 10,
  ok: true,
  outcome: { view: 'reconcile', response: { status: 'busy' } },
};

describe('ResultCard', () => {
  it('builds the raw response only once it is opened', () => {
    render(<ResultCard result={reconcileResult} />);

    expect(screen.queryByText(/"status": "busy"/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Raw response'));

    expect(screen.getByText(/"status": "busy"/)).toBeInTheDocument();
  });
});
