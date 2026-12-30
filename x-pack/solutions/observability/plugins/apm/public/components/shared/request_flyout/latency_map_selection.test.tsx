/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import React from 'react';
import { RequestFlyoutMapSelectionProvider, useRequestFlyoutMapSelection } from './latency_map';
import type { LatencyMapState } from '../../app/top_traces_overview/latency_map/latency_map_query';
import { RequestFlyoutContextProvider, useRequestFlyoutContext } from './request_flyout_context';
import type { RequestFlyoutContextValue } from './request_flyout_context';
import { TEST_CONTEXT } from './test_utils';

const selection: LatencyMapSelection = {
  from: '2024-01-01T00:10:00.000Z',
  to: '2024-01-01T00:40:00.000Z',
  minDuration: 1_500_001,
  maxDuration: 2_000_001,
};

function Probe() {
  const { filters } = useRequestFlyoutContext();
  const map = useRequestFlyoutMapSelection();
  return (
    <div>
      <span data-test-subj="appliedStart">{filters.start}</span>
      <span data-test-subj="appliedEnd">{filters.end}</span>
      <span data-test-subj="appliedKuery">{filters.kuery ?? ''}</span>
      <span data-test-subj="failedOnly">{String(map?.failedOnly)}</span>
      <span data-test-subj="hasSelection">{map?.selection ? 'yes' : 'no'}</span>
      <button type="button" data-test-subj="select" onClick={() => map?.setSelection(selection)}>
        select
      </button>
      <button type="button" data-test-subj="fail" onClick={() => map?.setFailedOnly(true)}>
        fail
      </button>
      <button type="button" data-test-subj="clear" onClick={() => map?.clear()}>
        clear
      </button>
    </div>
  );
}

function Harness({
  value,
  resetKey,
  inheritedSelection,
}: {
  value: RequestFlyoutContextValue;
  resetKey?: string;
  inheritedSelection?: LatencyMapState;
}) {
  return (
    <RequestFlyoutContextProvider value={value}>
      <RequestFlyoutMapSelectionProvider
        resetKey={resetKey}
        inheritedSelection={inheritedSelection}
      >
        <Probe />
      </RequestFlyoutMapSelectionProvider>
    </RequestFlyoutContextProvider>
  );
}

const selectAndFail = () => {
  fireEvent.click(screen.getByTestId('select'));
  fireEvent.click(screen.getByTestId('fail'));
};

describe('RequestFlyoutMapSelectionProvider', () => {
  it('drops the selection when the direction changes', () => {
    const { rerender } = render(<Harness value={TEST_CONTEXT} resetKey="forward" />);
    selectAndFail();

    rerender(<Harness value={TEST_CONTEXT} resetKey="reverse" />);

    expect(screen.getByTestId('hasSelection')).toHaveTextContent('no');
    expect(screen.getByTestId('failedOnly')).toHaveTextContent('false');
    expect(screen.getByTestId('appliedKuery')).toBeEmptyDOMElement();
    expect(screen.getByTestId('appliedStart')).toHaveTextContent(TEST_CONTEXT.filters.start);
  });

  it('drops a selection the time range has left behind and keeps the failed-only filter', () => {
    const { rerender } = render(<Harness value={TEST_CONTEXT} />);
    selectAndFail();

    rerender(
      <Harness
        value={{
          ...TEST_CONTEXT,
          filters: {
            ...TEST_CONTEXT.filters,
            start: '2024-01-01T02:00:00.000Z',
            end: '2024-01-01T03:00:00.000Z',
          },
        }}
      />
    );

    expect(screen.getByTestId('hasSelection')).toHaveTextContent('no');
    expect(screen.getByTestId('failedOnly')).toHaveTextContent('true');
    expect(screen.getByTestId('appliedKuery')).toHaveTextContent('event.outcome : "failure"');
    expect(screen.getByTestId('appliedStart')).toHaveTextContent('2024-01-01T02:00:00.000Z');
  });

  it('clips a selection the time range covers in part', () => {
    const { rerender } = render(<Harness value={TEST_CONTEXT} />);
    fireEvent.click(screen.getByTestId('select'));

    rerender(
      <Harness
        value={{
          ...TEST_CONTEXT,
          filters: { ...TEST_CONTEXT.filters, start: '2024-01-01T00:20:00.000Z' },
        }}
      />
    );

    expect(screen.getByTestId('hasSelection')).toHaveTextContent('yes');
    expect(screen.getByTestId('appliedStart')).toHaveTextContent('2024-01-01T00:20:00.000Z');
    expect(screen.getByTestId('appliedEnd')).toHaveTextContent(selection.to);
    expect(screen.getByTestId('appliedKuery')).toHaveTextContent(
      'span.duration.us >= 1501 and span.duration.us < 2001'
    );
  });

  describe('with an inherited selection', () => {
    const inherited: LatencyMapState = { selection, failedOnly: true };

    it('starts from it, and can be cleared without it coming back on a refresh', () => {
      const { rerender } = render(<Harness value={TEST_CONTEXT} inheritedSelection={inherited} />);

      expect(screen.getByTestId('hasSelection')).toHaveTextContent('yes');
      expect(screen.getByTestId('failedOnly')).toHaveTextContent('true');
      expect(screen.getByTestId('appliedStart')).toHaveTextContent(selection.from);

      fireEvent.click(screen.getByTestId('clear'));
      rerender(
        <Harness
          value={{
            ...TEST_CONTEXT,
            filters: { ...TEST_CONTEXT.filters, start: '2024-01-01T00:05:00.000Z' },
          }}
          inheritedSelection={inherited}
        />
      );

      expect(screen.getByTestId('hasSelection')).toHaveTextContent('no');
      expect(screen.getByTestId('appliedKuery')).toBeEmptyDOMElement();
      expect(screen.getByTestId('appliedStart')).toHaveTextContent('2024-01-01T00:05:00.000Z');
    });

    it('follows later changes to it', () => {
      const { rerender } = render(<Harness value={TEST_CONTEXT} inheritedSelection={inherited} />);
      const moved = { ...selection, from: '2024-01-01T00:20:00.000Z' };

      rerender(
        <Harness
          value={TEST_CONTEXT}
          inheritedSelection={{ selection: moved, failedOnly: false }}
        />
      );

      expect(screen.getByTestId('appliedStart')).toHaveTextContent(moved.from);
      expect(screen.getByTestId('failedOnly')).toHaveTextContent('false');

      rerender(<Harness value={TEST_CONTEXT} inheritedSelection={{ failedOnly: false }} />);

      expect(screen.getByTestId('hasSelection')).toHaveTextContent('no');
    });
  });
});
