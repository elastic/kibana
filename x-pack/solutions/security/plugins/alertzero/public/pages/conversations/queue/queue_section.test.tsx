/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { fireEvent, screen } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { RecommendedAction } from '@kbn/agentic-investigations-common';
import type { ProposalItem } from '../../../../common/proposals/list';
import { proposalToInvestigation } from '../proposal_to_investigation';
import { QueueSection } from './queue_section';
import type { QueueSection as QueueSectionState } from './use_queue_section';

const proposal = (overrides: Partial<ProposalItem> = {}): ProposalItem =>
  ({
    id: 'prop-1',
    conversationId: 'conv-1',
    title: 'Close the false positives',
    category: 'respond',
    impact: 'high',
    confidence: 'high',
    status: 'pending',
    createdAt: '2024-01-01T00:00:00Z',
    conversationAssignees: [],
    actionInput: { alertIds: ['alert-1', 'alert-2'] },
    ...overrides,
  }) as ProposalItem;

const sectionOf = (id: RecommendedAction, proposals: ProposalItem[]): QueueSectionState => ({
  id,
  total: proposals.length,
  proposals,
  investigations: proposals.map(proposalToInvestigation),
  isOpen: true,
  onToggle: jest.fn(),
  loadingRows: 0,
  hasLoadError: false,
  loadError: undefined,
  isRefetchingRows: false,
  hasLoadMoreError: false,
  loadMoreError: undefined,
  hasCountError: false,
  retry: jest.fn(),
  remaining: 0,
  canLoadMore: false,
  loadMore: jest.fn(),
  isLoadingMore: false,
});

const renderSection = (id: RecommendedAction, proposals: ProposalItem[]) => {
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const onClickCard = jest.fn();
  const onViewTrail = jest.fn();
  renderWithKibanaRenderContext(
    <KibanaContextProvider services={{ analytics: { reportEvent: jest.fn() } }}>
      <Router history={history}>
        <QueueSection
          section={sectionOf(id, proposals)}
          entityFilter={null}
          onClickAction={jest.fn()}
          onClickCard={onClickCard}
          onViewTrail={onViewTrail}
          onOpenChat={jest.fn()}
          getChatHref={() => undefined}
          renderAssignees={() => null}
          onCopyLink={jest.fn()}
        />
      </Router>
    </KibanaContextProvider>
  );
  return { history, onClickCard, onViewTrail };
};

describe.each([
  { id: 'respond' as const, label: 'an open row', status: 'pending' as const },
  { id: 'closed' as const, label: 'a closed row', status: 'succeeded' as const },
])('QueueSection View trail link on $label', ({ id, status }) => {
  it('renders View trail for a proposal with an alert id and the link target is /trails?alert=<id>&proposal=<proposal id>', () => {
    renderSection(id, [proposal({ status })]);

    const link = screen.getByRole('link', { name: 'View trail for Close the false positives' });
    expect(link).toHaveTextContent('View trail');
    expect(link).toHaveAttribute('href', '/trails?alert=alert-1&proposal=prop-1');
  });

  it('names the root of a revised proposal, which is what the trail matches on', () => {
    const { onViewTrail } = renderSection(id, [proposal({ status, rootProposalId: 'root-1' })]);

    expect(screen.getByRole('link', { name: /View trail for/ })).toHaveAttribute(
      'href',
      '/trails?alert=alert-1&proposal=root-1'
    );
    fireEvent.click(screen.getByText('View trail'));
    expect(onViewTrail).toHaveBeenCalledWith('alert-1', 'root-1');
  });

  it('renders no link when there is no alert id', () => {
    renderSection(id, [proposal({ status, actionInput: { alertIds: [] } })]);

    expect(screen.queryByText('View trail')).not.toBeInTheDocument();
    expect(screen.queryByTestId('conversationRowActions')).not.toBeInTheDocument();
  });

  it('renders no link when the proposal has no action input', () => {
    renderSection(id, [proposal({ status, actionInput: undefined })]);

    expect(screen.queryByText('View trail')).not.toBeInTheDocument();
  });

  it('opens the trail where the user is on a plain click, without navigating or opening the card', () => {
    const { history, onClickCard, onViewTrail } = renderSection(id, [proposal({ status })]);

    fireEvent.click(screen.getByText('View trail'));

    expect(onViewTrail).toHaveBeenCalledTimes(1);
    expect(onViewTrail).toHaveBeenCalledWith('alert-1', 'prop-1');
    expect(history.location.pathname).toBe('/');
    expect(onClickCard).not.toHaveBeenCalled();
  });

  it('leaves a modified click to the browser, which opens the Trails page in a new tab', () => {
    const { history, onViewTrail } = renderSection(id, [proposal({ status })]);

    fireEvent.click(screen.getByText('View trail'), { ctrlKey: true });

    expect(onViewTrail).not.toHaveBeenCalled();
    expect(history.location.pathname).toBe('/');
  });
});
