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
    { candidate: 'Disk pressure', confidence: 0.05, status: 'dismissed' },
    { candidate: 'Bot traffic', confidence: 0.02, status: 'dismissed' },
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

const moreHypothesesChip = () =>
  screen.getByTestId('investigationHypothesisTreeNode-moreHypotheses');
const hypothesesChip = () => screen.getByTestId('investigationHypothesisTreeNode-hypotheses');
const expandHypotheses = () => fireEvent.keyDown(moreHypothesesChip(), { key: 'Enter' });
const toggleHypotheses = () => fireEvent.keyDown(hypothesesChip(), { key: 'Enter' });
const shownHypotheses = () =>
  screen.queryAllByTestId('investigationHypothesisTreeNode-hypothesis').length;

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

  it('expands the hypothesis row, and hides it from the chip, which folds it again', () => {
    renderFlyout();
    expect(shownHypotheses()).toBe(5);

    expandHypotheses();
    expect(shownHypotheses()).toBe(7);

    toggleHypotheses();
    expect(shownHypotheses()).toBe(0);
    expect(hypothesesChip()).toHaveAttribute('aria-expanded', 'false');

    toggleHypotheses();
    expect(shownHypotheses()).toBe(5);
    expect(moreHypothesesChip()).toBeInTheDocument();
  });

  it('moves focus to the first revealed hypothesis on expanding', () => {
    renderFlyout();
    expect(moreHypothesesChip()).toHaveAttribute('aria-expanded', 'false');

    expandHypotheses();
    expect(screen.queryByTestId('investigationHypothesisTreeNode-moreHypotheses')).toBeNull();
    expect(hypothesisNode('Disk pressure')).toHaveFocus();
  });

  it('closes the details of a hypothesis that hiding the row hides', () => {
    renderFlyout();
    fireEvent.keyDown(hypothesisNode('Stalled controller'), { key: 'Enter' });
    expect(detail()).toBeInTheDocument();

    toggleHypotheses();
    expect(detail()).not.toBeInTheDocument();
    // Showing the row again does not reopen the details.
    toggleHypotheses();
    expect(hypothesisNode('Stalled controller')).toBeInTheDocument();
    expect(detail()).not.toBeInTheDocument();
  });

  it('keeps the details of another node open while the row is hidden', () => {
    renderFlyout();
    fireEvent.keyDown(screen.getByTestId('investigationHypothesisTreeNode-conclusion'), {
      key: 'Enter',
    });
    expect(detail()).toBeInTheDocument();

    toggleHypotheses();
    expect(detail()).toBeInTheDocument();
  });

  it('closes the details of a hypothesis that a live update ranks out of the folded row', () => {
    const { rerender } = renderFlyout();
    fireEvent.keyDown(hypothesisNode('Scheduling'), { key: 'Enter' });
    expect(detail()).toBeInTheDocument();

    rerender(
      <EuiProvider>
        <I18nProvider>
          <HypothesisTreeFlyout
            input={{
              ...input,
              hypotheses: input.hypotheses.map((hypothesis) =>
                hypothesis.candidate === 'Scheduling'
                  ? { ...hypothesis, confidence: 0 }
                  : hypothesis
              ),
            }}
            onClose={jest.fn()}
          />
        </I18nProvider>
      </EuiProvider>
    );
    expect(detail()).not.toBeInTheDocument();
    // Expanding the row shows the hypothesis again without reopening its details.
    expandHypotheses();
    expect(hypothesisNode('Scheduling')).toBeInTheDocument();
    expect(detail()).not.toBeInTheDocument();
  });

  it('unfolds the proposed actions and closes the details of one that folding hides', () => {
    renderFlyout();
    const showMoreActions = () =>
      fireEvent.click(screen.getByTestId('investigationHypothesisTreeMoreActions'));
    const showFewerActions = () =>
      fireEvent.click(screen.getByTestId('investigationHypothesisTreeFewerActions'));

    showMoreActions();
    fireEvent.click(screen.getByTestId('investigationHypothesisTreeAction-0'));
    showFewerActions();
    expect(screen.getByTestId('proposalDecisionStub')).toHaveTextContent('p-1');

    showMoreActions();
    fireEvent.click(screen.getByTestId('investigationHypothesisTreeAction-4'));
    expect(screen.getByTestId('proposalDecisionStub')).toHaveTextContent('p-5');
    showFewerActions();
    expect(detail()).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationHypothesisTreeAction-3')).not.toBeInTheDocument();
    showMoreActions();
    expect(detail()).not.toBeInTheDocument();
  });

  it('hands focus to the other actions button when the one used disappears', () => {
    renderFlyout();
    const moreButton = () => screen.getByTestId('investigationHypothesisTreeMoreActions');
    const fewerButton = () => screen.getByTestId('investigationHypothesisTreeFewerActions');

    moreButton().focus();
    fireEvent.click(moreButton());
    expect(screen.queryByTestId('investigationHypothesisTreeMoreActions')).toBeNull();
    expect(fewerButton()).toHaveFocus();

    fireEvent.click(fewerButton());
    expect(moreButton()).toHaveFocus();
  });
});
