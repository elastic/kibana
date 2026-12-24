/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { ChangesPanel } from './changes_panel';
import type { DecisionTreeVersionDetail } from './types';
import { useDecisionTreeVersion } from './use_decision_trees';

jest.mock('./use_decision_trees');

const mockUseDecisionTreeVersion = useDecisionTreeVersion as jest.MockedFunction<
  typeof useDecisionTreeVersion
>;

const version: DecisionTreeVersionDetail = {
  tree_id: 'symptom:checkout-high-latency',
  version: 1,
  author: 'reinforcement',
  summary: 'Initial tree',
  reinforced: true,
  node_count: 2,
  edge_count: 1,
  learning_count: 0,
  created_at: '2026-09-09T12:00:00.000Z',
  markdown: '',
  mermaid: '',
  evidence_gatherer_metadata: [],
  learnings: [],
  counts: { nodes: [], edges: [] },
  edges_reinforced: [{ source_node_id: 'S', target_node_id: 'E1', condition: 'pool exhausted' }],
};

describe('ChangesPanel', () => {
  it('lists the edges a version confirmed as causal, even without a prior version', () => {
    mockUseDecisionTreeVersion.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { version },
    } as unknown as ReturnType<typeof useDecisionTreeVersion>);

    render(
      <I18nProvider>
        <ChangesPanel symptom="checkout-high-latency" version={1} />
      </I18nProvider>
    );

    expect(screen.getByTestId('nightshiftDecisionTreeChangesInitial')).toBeInTheDocument();
    const reinforcedEdges = within(screen.getByTestId('nightshiftDecisionTreeChangesReinforced'));
    expect(reinforcedEdges.getByText('Confirmed causal edges')).toBeInTheDocument();
    expect(reinforcedEdges.getByText('S → E1 (pool exhausted)')).toBeInTheDocument();
  });

  it('labels the causal path of a version that did not reinforce the tree as recorded', () => {
    mockUseDecisionTreeVersion.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { version: { ...version, reinforced: false } },
    } as unknown as ReturnType<typeof useDecisionTreeVersion>);

    render(
      <I18nProvider>
        <ChangesPanel symptom="checkout-high-latency" version={1} />
      </I18nProvider>
    );

    expect(
      within(screen.getByTestId('nightshiftDecisionTreeChangesReinforced')).getByText(
        'Causal path recorded (not reinforced)'
      )
    ).toBeInTheDocument();
  });

  it("shows the server's error and retries the version query", () => {
    const refetch = jest.fn(() => new Promise(() => {}));
    mockUseDecisionTreeVersion.mockReturnValue({
      isLoading: false,
      isError: true,
      error: { body: { message: 'Version 3 of checkout-high-latency not found' } },
      data: undefined,
      refetch,
    } as unknown as ReturnType<typeof useDecisionTreeVersion>);

    render(
      <I18nProvider>
        <ChangesPanel symptom="checkout-high-latency" version={3} />
      </I18nProvider>
    );

    expect(screen.getByTestId('nightshiftDecisionTreeChangesErrorDetails')).toHaveTextContent(
      'Version 3 of checkout-high-latency not found'
    );
    fireEvent.click(screen.getByTestId('nightshiftDecisionTreeChangesRetryButton'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the error and its Retry button while a retry is loading', () => {
    const failed = {
      isLoading: false,
      isError: true,
      error: { body: { message: 'Version 3 of checkout-high-latency not found' } },
      data: undefined,
      refetch: jest.fn(() => new Promise(() => {})),
    };
    mockUseDecisionTreeVersion.mockReturnValue(
      failed as unknown as ReturnType<typeof useDecisionTreeVersion>
    );
    const { rerender } = render(
      <I18nProvider>
        <ChangesPanel symptom="checkout-high-latency" version={3} />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId('nightshiftDecisionTreeChangesRetryButton'));
    // React Query clears the error while a query with no data refetches.
    mockUseDecisionTreeVersion.mockReturnValue({
      ...failed,
      isLoading: true,
      isError: false,
      error: null,
    } as unknown as ReturnType<typeof useDecisionTreeVersion>);
    rerender(
      <I18nProvider>
        <ChangesPanel symptom="checkout-high-latency" version={3} />
      </I18nProvider>
    );

    expect(screen.queryByTestId('nightshiftDecisionTreeChangesLoading')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftDecisionTreeChangesRetryButton')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftDecisionTreeChangesErrorDetails')).toHaveTextContent(
      'Version 3 of checkout-high-latency not found'
    );
  });
});
