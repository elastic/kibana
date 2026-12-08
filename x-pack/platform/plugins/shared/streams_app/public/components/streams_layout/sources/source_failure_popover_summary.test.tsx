/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EMPTY_SOURCE_REQUESTS } from '../../../services/unit_stats_client/map_stats_response';
import type { SourceFailedView } from '../../../services/unit_stats_client/types';
import { SourceFailurePopoverSummary } from './source_failure_popover_summary';

const SUMMARY = 'streamsSourceFailurePopoverSummary';
const refused = { rate: 0.5, unit: '{request}', percentage: 100 };
const REFUSING: SourceFailedView = {
  ...EMPTY_SOURCE_REQUESTS.failed,
  total: refused,
  authentication: refused,
  authorization: { rate: 0, unit: '{request}', percentage: 0 },
  throttled: { rate: 0, unit: '{request}', percentage: 0 },
  breakdown: [{ statusCode: 401, ...refused }],
};

describe('SourceFailurePopoverSummary', () => {
  it('shows each class with failures, its figures and its cause', () => {
    render(<SourceFailurePopoverSummary failed={REFUSING} minutes={15} />);

    expect(screen.getByText('Request failures')).toBeInTheDocument();
    expect(screen.getByTestId(`${SUMMARY}Subtitle`).textContent).toBe(
      'Of requests in the last 15 minutes'
    );
    expect(screen.getByTestId(`${SUMMARY}AuthenticationPercentage`).textContent).toContain('100%');
    expect(screen.getByTestId(`${SUMMARY}AuthenticationRate`).textContent).toContain('0.50/s');
    expect(screen.getByTestId(`${SUMMARY}AuthenticationCause`).textContent).toBe(
      'Credentials refused. Check the API key used by the sender.'
    );
    expect(screen.queryByTestId(`${SUMMARY}Authorization`)).toBeNull();
    expect(screen.queryByTestId(`${SUMMARY}Other`)).toBeNull();
  });

  it('renders nothing when nothing failed', () => {
    const { container } = render(
      <SourceFailurePopoverSummary failed={EMPTY_SOURCE_REQUESTS.failed} minutes={15} />
    );

    expect(container).toBeEmptyDOMElement();
  });
});
