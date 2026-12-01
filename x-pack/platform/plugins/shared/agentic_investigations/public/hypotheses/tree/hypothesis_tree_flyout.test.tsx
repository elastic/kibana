/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import {
  useIsApprovingProposal,
  useIsDecliningProposal,
  useProposal,
} from '@kbn/proposals-plugin/public';
import type { InvestigationProposalSummary } from '../../../common/investigations/investigation';
import type { HypothesisTreeInput } from './build_hypothesis_graph';
import { HypothesisTreeFlyout } from './hypothesis_tree_flyout';

jest.mock('@kbn/proposals-plugin/public');
jest.mock('./proposal_decision', () => ({
  ProposalDecision: ({ proposalId }: { proposalId: string }) => (
    <div data-test-subj="proposalDecisionStub">{proposalId}</div>
  ),
}));

const proposal = (id: string): InvestigationProposalSummary => ({
  id,
  title: `Action ${id}`,
  comment: '',
  status: 'pending',
  impact: 'low',
  confidence: 'medium',
  created_at: '2026-07-28T14:00:00.000Z',
});

const input: HypothesisTreeInput = {
  id: 'conv-1',
  title: 'Projects stuck',
  subjects: [],
  hypotheses: [
    { candidate: 'Stalled controller', confidence: 0.9, status: 'confirmed' },
    { candidate: 'Stale view', confidence: 0.4, status: 'dismissed' },
    { candidate: 'Slow readiness', confidence: 0.3, status: 'dismissed' },
    { candidate: 'Bad rotation', confidence: 0.2, status: 'dismissed' },
    { candidate: 'Scheduling', confidence: 0.1, status: 'dismissed' },
  ],
  conclusion: 'The controller stalled.',
  proposals: ['p-1', 'p-2', 'p-3', 'p-4', 'p-5'].map(proposal),
  isRunning: false,
};

const renderFlyout = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <HypothesisTreeFlyout input={input} onClose={jest.fn()} />
      </I18nProvider>
    </EuiProvider>
  );

const hypothesisNode = (candidate: string): HTMLElement =>
  screen
    .getAllByTestId('investigationHypothesisTreeNode-hypothesis')
    .find((node) => within(node).queryByText(candidate) !== null) as HTMLElement;

const moreHypothesesCard = () =>
  screen.getByTestId('investigationHypothesisTreeNode-moreHypotheses');
const showFewerHypotheses = () =>
  screen.getByTestId('investigationHypothesisTreeShowFewerHypotheses');
const expandHypotheses = () => fireEvent.keyDown(moreHypothesesCard(), { key: 'Enter' });
const foldHypotheses = () => fireEvent.click(showFewerHypotheses());

const detail = () => screen.queryByTestId('investigationHypothesisTreeDetail');

describe('HypothesisTreeFlyout', () => {
  beforeAll(() => {
    global.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(() => {
    jest.mocked(useProposal).mockReturnValue({ data: undefined } as ReturnType<typeof useProposal>);
    jest.mocked(useIsApprovingProposal).mockReturnValue(false);
    jest.mocked(useIsDecliningProposal).mockReturnValue(false);
  });

  it('expands the hypothesis row and folds it again', () => {
    renderFlyout();
    expect(screen.getAllByTestId('investigationHypothesisTreeNode-hypothesis')).toHaveLength(3);

    expandHypotheses();
    expect(screen.getAllByTestId('investigationHypothesisTreeNode-hypothesis')).toHaveLength(5);

    foldHypotheses();
    expect(screen.getAllByTestId('investigationHypothesisTreeNode-hypothesis')).toHaveLength(3);
  });

  it('moves focus to the first revealed hypothesis on expanding and back to the card on folding', () => {
    renderFlyout();
    expect(moreHypothesesCard()).toHaveAttribute('aria-expanded', 'false');

    expandHypotheses();
    expect(screen.queryByTestId('investigationHypothesisTreeNode-moreHypotheses')).toBeNull();
    expect(hypothesisNode('Bad rotation')).toHaveFocus();
    expect(showFewerHypotheses()).toHaveAttribute('aria-label', 'Show fewer hypotheses');

    foldHypotheses();
    expect(moreHypothesesCard()).toHaveFocus();
  });

  it('keeps the details of a hypothesis that stays shown when the row folds', () => {
    renderFlyout();
    expandHypotheses();
    fireEvent.keyDown(hypothesisNode('Stalled controller'), { key: 'Enter' });
    expect(detail()).toBeInTheDocument();

    foldHypotheses();
    expect(detail()).toBeInTheDocument();
  });

  it('closes the details of a hypothesis that folding hides', () => {
    renderFlyout();
    expandHypotheses();
    fireEvent.keyDown(hypothesisNode('Scheduling'), { key: 'Enter' });
    expect(detail()).toBeInTheDocument();

    foldHypotheses();
    expect(detail()).not.toBeInTheDocument();
    // Expanding again shows the hypothesis without reopening its details.
    expandHypotheses();
    expect(hypothesisNode('Scheduling')).toBeInTheDocument();
    expect(detail()).not.toBeInTheDocument();
  });

  it('unfolds the proposed actions and closes the details of one that folding hides', () => {
    renderFlyout();
    const toggleActions = () =>
      fireEvent.click(screen.getByTestId('investigationHypothesisTreeMoreActions'));

    toggleActions();
    fireEvent.click(screen.getByTestId('investigationHypothesisTreeAction-0'));
    toggleActions();
    expect(screen.getByTestId('proposalDecisionStub')).toHaveTextContent('p-1');

    toggleActions();
    fireEvent.click(screen.getByTestId('investigationHypothesisTreeAction-4'));
    expect(screen.getByTestId('proposalDecisionStub')).toHaveTextContent('p-5');
    toggleActions();
    expect(detail()).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationHypothesisTreeAction-3')).not.toBeInTheDocument();
    toggleActions();
    expect(detail()).not.toBeInTheDocument();
  });
});
