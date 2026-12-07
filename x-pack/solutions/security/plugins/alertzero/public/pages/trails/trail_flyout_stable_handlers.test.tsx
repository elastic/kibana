/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { TrailResolution } from '@kbn/alertzero-common';
import { useTrailByBatch } from '../../hooks/use_trails_api';
import { TrailFlyout } from './trail_flyout';
import type { TrailPinContextValue } from './graph/trail_pin_context';
import { renderWithProviders } from './graph/__fixtures__/render_with_providers';
import { forkedTrail } from './graph/__fixtures__/trail_fixtures';

jest.mock('../../hooks/use_trails_api');

// What the flyout hands to the graph and to the summary: the handlers and the pin context, whose
// identity decides whether every alert row of the tab renders again.
const mockGraphProps = jest.fn();
const mockSummaryContext = jest.fn();

jest.mock('./graph/trail_graph', () => ({
  TrailGraph: (props: unknown) => {
    mockGraphProps(props);
    return null;
  },
}));

jest.mock('./summary/trail_summary_panel', () => {
  const { useContext } = jest.requireActual('react');
  const { TrailPinContext } = jest.requireActual('./graph/trail_pin_context');
  return {
    TrailSummaryPanel: () => {
      mockSummaryContext(useContext(TrailPinContext));
      return null;
    },
  };
});

const mockUseTrailByBatch = useTrailByBatch as jest.Mock;
const loaded = (data: TrailResolution) => ({
  data,
  isLoading: false,
  error: null,
  refetch: jest.fn(),
});

type FlyoutProps = React.ComponentProps<typeof TrailFlyout>;

const baseProps = (overrides: Partial<FlyoutProps> = {}): FlyoutProps => ({
  batchExecutionId: 'batch-exec-1',
  alertId: 'a1',
  view: 'graph',
  onViewChange: jest.fn(),
  pinnedAlertId: 'a1',
  onPinChange: jest.fn(),
  onlyPath: false,
  onOnlyPathChange: jest.fn(),
  onClose: jest.fn(),
  ...overrides,
});

const lastProps = <T,>(mock: jest.Mock): T => mock.mock.calls[mock.mock.calls.length - 1][0];

describe('TrailFlyout handlers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // A new resolution object on every render, like a poll that returns the same trail again.
    mockUseTrailByBatch.mockImplementation(() =>
      loaded({ kind: 'trail', trail: forkedTrail('a1') })
    );
  });

  it('hands the graph the same onPinChange and onShowSummary on every render while its inputs are the same', () => {
    const props = baseProps();
    const { rerender } = renderWithProviders(<TrailFlyout {...props} />);
    const first = lastProps<{ onPinChange: unknown; onShowSummary: unknown }>(mockGraphProps);

    rerender(<TrailFlyout {...props} />);
    rerender(<TrailFlyout {...props} />);

    expect(mockGraphProps.mock.calls.length).toBeGreaterThanOrEqual(3);
    mockGraphProps.mock.calls.forEach(([graphProps]) => {
      expect(graphProps.onPinChange).toBe(first.onPinChange);
      expect(graphProps.onShowSummary).toBe(first.onShowSummary);
    });
  });

  it('hands the summary rows the same pin context on every render while its inputs are the same', () => {
    const props = baseProps({ view: 'summary' });
    const { rerender } = renderWithProviders(<TrailFlyout {...props} />);
    const first = lastProps<TrailPinContextValue | undefined>(mockSummaryContext);

    rerender(<TrailFlyout {...props} />);
    rerender(<TrailFlyout {...props} />);

    expect(first).toBeDefined();
    mockSummaryContext.mock.calls.forEach(([context]) => expect(context).toBe(first));
  });

  it('still pins through the run the trail resolved to', () => {
    const onPinChange = jest.fn();
    renderWithProviders(<TrailFlyout {...baseProps({ onPinChange })} />);

    lastProps<{ onPinChange: (alertId: string | undefined) => void }>(mockGraphProps).onPinChange(
      'a2'
    );

    expect(onPinChange).toHaveBeenCalledWith('a2', 'batch-exec-1');
  });

  it('hands out a new onPinChange when the run the trail resolved to changes', () => {
    const props = baseProps();
    const { rerender } = renderWithProviders(<TrailFlyout {...props} />);
    const first = lastProps<{ onPinChange: unknown }>(mockGraphProps).onPinChange;
    mockUseTrailByBatch.mockImplementation(() =>
      loaded({ kind: 'trail', trail: { ...forkedTrail('a1'), batchExecutionId: 'batch-exec-2' } })
    );

    rerender(<TrailFlyout {...props} />);

    expect(lastProps<{ onPinChange: unknown }>(mockGraphProps).onPinChange).not.toBe(first);
  });
});
