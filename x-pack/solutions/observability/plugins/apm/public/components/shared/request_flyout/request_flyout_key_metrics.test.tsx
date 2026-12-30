/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { LatencyMapState } from '../../app/top_traces_overview/latency_map/latency_map_query';
import { RequestFlyoutMapSelectionProvider } from './latency_map';
import { RequestFlyoutContextProvider } from './request_flyout_context';
import type { RequestFlyoutContextValue } from './request_flyout_context';
import { RequestFlyoutKeyMetrics } from './request_flyout_key_metrics';
import { TEST_CONTEXT } from './test_utils';

jest.mock('./latency_map', () => ({
  ...jest.requireActual('./latency_map'),
  RequestFlyoutLatencyMap: () => <div data-test-subj="latencyMap" />,
}));
jest.mock('./red_metrics', () => ({
  RequestFlyoutRedMetrics: () => <div data-test-subj="redMetrics" />,
}));
jest.mock('./latency_distribution', () => ({ RequestFlyoutLatencyDistribution: () => null }));

const context: RequestFlyoutContextValue = {
  ...TEST_CONTEXT,
  deps: {
    ...TEST_CONTEXT.deps,
    core: { featureFlags: { useBooleanValue: () => true } } as unknown as CoreStart,
  },
};

function Harness({ inheritedSelection }: { inheritedSelection: LatencyMapState }) {
  return (
    <RequestFlyoutContextProvider value={context}>
      <RequestFlyoutMapSelectionProvider inheritedSelection={inheritedSelection}>
        <RequestFlyoutKeyMetrics allowLatencyMap />
      </RequestFlyoutMapSelectionProvider>
    </RequestFlyoutContextProvider>
  );
}

describe('RequestFlyoutKeyMetrics', () => {
  it('goes back to the map when it inherits a selection while showing the metrics', () => {
    const { rerender } = render(<Harness inheritedSelection={{ failedOnly: false }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Key metrics' }));
    expect(screen.getByTestId('redMetrics')).toBeInTheDocument();

    const inherited = { failedOnly: true };
    rerender(<Harness inheritedSelection={inherited} />);
    expect(screen.getByTestId('latencyMap')).toBeInTheDocument();

    // Leaving the map clears the selection, so the metrics stay open.
    fireEvent.click(screen.getByRole('button', { name: 'Key metrics' }));
    expect(screen.getByTestId('redMetrics')).toBeInTheDocument();
  });
});
