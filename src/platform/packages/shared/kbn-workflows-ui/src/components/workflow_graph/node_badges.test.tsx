/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { NodeFailureBadge } from './node_badges';

const tooltipOf = () =>
  screen.getByTestId('workflowGraphNodeFailureBadge').getAttribute('aria-label');

describe('NodeFailureBadge', () => {
  it('names the configured retry delay', () => {
    render(<NodeFailureBadge maxAttempts={3} delay="10s" continuesOnFailure={false} />);
    expect(tooltipOf()).toContain('10s');
  });

  it('shows no delay when none is configured', () => {
    render(<NodeFailureBadge maxAttempts={3} delay={undefined} continuesOnFailure={false} />);
    expect(tooltipOf()).toBe('Retries 3×');
  });

  it('does not predict that the workflow stops once retries run out', () => {
    // A fallback route can still run, so the badge only describes the retry itself.
    render(<NodeFailureBadge maxAttempts={3} delay="10s" continuesOnFailure={false} />);
    expect(tooltipOf()).not.toMatch(/stops/i);
  });

  it('keeps the continue outcome when the step continues on failure', () => {
    render(<NodeFailureBadge maxAttempts={3} delay={undefined} continuesOnFailure />);
    expect(tooltipOf()).toBe('Retries 3×, then the workflow continues if it still fails');
  });

  it('describes continue-only without retry details', () => {
    render(<NodeFailureBadge maxAttempts={undefined} delay={undefined} continuesOnFailure />);
    expect(tooltipOf()).toBe('The workflow continues if this step fails');
  });
});
