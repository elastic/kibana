/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider, useResizeObserver } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { InvestigationSummary } from '../../../../common';
import { InvestigationCard } from './card';

// jsdom has no ResizeObserver, so the card's actions width is supplied here.
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useResizeObserver: jest.fn(() => ({ width: 0, height: 0 })),
}));

const investigation = (overrides: Partial<InvestigationSummary> = {}): InvestigationSummary => ({
  id: 'conv-1',
  title: 'Checkout latency spike',
  title_pending: false,
  created_at: '2026-07-28T14:00:00.000Z',
  updated_at: '2026-07-28T14:00:00.000Z',
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open', severity: 'high', summary: 'Checkout p99 tripled after a deploy.' },
  in_progress: false,
  subjects: [
    {
      type: 'alert',
      id: 'alert-1',
      snapshot: { rule_name: 'Latency rule' },
      created_at: '2026-07-28T14:00:00.000Z',
    },
    { type: 'alert', id: 'alert-2', created_at: '2026-07-28T14:00:00.000Z' },
  ],
  impact: {
    entities: [
      { id: 'checkout', name: 'checkout' },
      { id: 'cart', name: 'cart' },
      { id: 'payments', name: 'payments' },
      { id: 'search', name: 'search' },
    ],
    created_at: '2026-07-28T14:00:00.000Z',
  },
  pending_proposal_count: 2,
  ...overrides,
});

const renderCard = (props: React.ComponentProps<typeof InvestigationCard>) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <InvestigationCard {...props} />
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationCard', () => {
  describe('age', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-07-30T14:00:00.000Z'));
    });
    afterEach(() => jest.useRealTimers());

    const aged = {
      created_at: '2026-07-28T14:00:00.000Z',
      updated_at: '2026-07-30T12:00:00.000Z',
    };

    it('shows when the investigation was created by default', () => {
      renderCard({ investigation: investigation(aged) });

      expect(screen.getByText('2 days ago')).toBeInTheDocument();
      expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
    });

    it('shows when it was last updated, labelled, when the host asks for it', () => {
      renderCard({ investigation: investigation(aged), timestamp: 'updated' });

      expect(screen.getByText(/Updated/)).toHaveTextContent('Updated 2 hours ago');
      expect(screen.queryByText('2 days ago')).not.toBeInTheDocument();
    });

    it('marks the age with a dot when the host says the viewer has not seen the result', () => {
      const { rerender } = renderCard({
        investigation: investigation(aged),
        timestamp: 'updated',
        isNew: true,
      });

      const marker = screen.getByTestId('investigationCardNew');
      expect(marker).toHaveTextContent('Updated 2 hours ago');
      expect(marker).not.toHaveTextContent('(new)');
      expect(screen.getByText('New result')).toBeInTheDocument();

      rerender(
        <EuiProvider>
          <I18nProvider>
            <InvestigationCard investigation={investigation(aged)} timestamp="updated" />
          </I18nProvider>
        </EuiProvider>
      );
      expect(screen.queryByTestId('investigationCardNew')).not.toBeInTheDocument();
      expect(screen.queryByText('New result')).not.toBeInTheDocument();
    });
  });

  it('shows the title, summary, and impacted entities, but not subjects or proposals', () => {
    renderCard({ investigation: investigation() });

    expect(screen.getByTestId('investigationCardTitle')).toHaveTextContent(
      'Checkout latency spike'
    );
    expect(screen.getByTestId('investigationCardSummary')).toHaveTextContent(
      'Checkout p99 tripled after a deploy.'
    );
    expect(screen.queryByText(/Latency rule/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId('investigationCardEntity').map((el) => el.textContent)).toEqual([
      'checkout',
      'cart',
      'payments',
    ]);
    expect(screen.getByText('+1')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationCardPendingProposals')).not.toBeInTheDocument();
  });

  it('shows in-progress status beside the age, and leaves out severity and what is missing', () => {
    renderCard({
      investigation: investigation({
        in_progress: true,
        metadata: { status: 'open', severity: 'critical' },
        subjects: [],
        impact: undefined,
        pending_proposal_count: undefined,
      }),
    });

    expect(screen.getByText('•')).toBeInTheDocument();
    expect(screen.getByTestId('investigationCardRunning')).toHaveTextContent('In progress');
    expect(screen.getByTestId('investigationCardRunningDots')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationCardSeverity')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationCardSummary')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationCardPendingProposals')).not.toBeInTheDocument();
  });

  it.each([
    [
      "the first alert's rule name",
      investigation({ title: 'New conversation', title_pending: true }),
      'Latency rule',
    ],
    [
      "a generic title rather than a Slack thread's question",
      investigation({
        title: 'New conversation',
        title_pending: true,
        subjects: [
          {
            type: 'slack_thread',
            id: 'team:T1/channel:C1/thread:1.0',
            summary: 'why is checkout slow?',
            slack: { channel: 'C1', thread_ts: '1.0' },
            created_at: '2026-07-28T14:00:00.000Z',
          },
        ],
      }),
      'New investigation',
    ],
    [
      "a generic title rather than an alert's summary or ID without a rule name",
      investigation({
        title: 'New conversation',
        title_pending: true,
        subjects: [
          {
            type: 'alert',
            id: 'alert-1',
            summary: 'p99 latency above 2s on checkout for 5 minutes',
            created_at: '2026-07-28T14:00:00.000Z',
          },
        ],
      }),
      'New investigation',
    ],
    [
      "the question of a manual start whose run did not finish, cut to a headline's length",
      investigation({
        title: 'New conversation',
        title_pending: true,
        last_run_status: 'failed',
        subjects: [
          {
            type: 'manual',
            id: 'manual',
            summary: `Why is checkout slow? ${'x'.repeat(200)}`,
            created_at: '2026-07-28T14:00:00.000Z',
          },
        ],
      }),
      `Why is checkout slow? ${'x'.repeat(78)}…`,
    ],
    [
      "a generic title rather than an alert's summary when its run did not finish",
      investigation({
        title: 'New conversation',
        title_pending: true,
        last_run_status: 'failed',
        subjects: [
          {
            type: 'alert',
            id: 'alert-1',
            summary: 'p99 latency above 2s on checkout for 5 minutes',
            created_at: '2026-07-28T14:00:00.000Z',
          },
        ],
      }),
      'New investigation',
    ],
    [
      "a generic title rather than a manual start's question",
      investigation({
        title: 'New conversation',
        title_pending: true,
        subjects: [
          {
            type: 'manual',
            id: 'manual',
            summary: 'why is checkout slow?',
            created_at: '2026-07-28T14:00:00.000Z',
          },
        ],
      }),
      'New investigation',
    ],
    [
      'a generic title without a subject',
      investigation({ title: 'New conversation', title_pending: true, subjects: [] }),
      'New investigation',
    ],
  ])('names an investigation Agent Builder has not titled yet after %s', (_, item, expected) => {
    renderCard({ investigation: item });

    expect(screen.getByTestId('investigationCardTitle')).toHaveTextContent(expected);
  });

  it('calls onClick with the investigation on click and on Enter', () => {
    const onClick = jest.fn();
    const item = investigation();
    renderCard({ investigation: item, onClick });

    fireEvent.click(screen.getByTestId('investigationCardButton'));
    fireEvent.keyDown(screen.getByTestId('investigationCardButton'), { key: 'Enter' });

    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onClick).toHaveBeenCalledWith(item);
  });

  it('announces a new result in the card button name, which replaces its content for screen readers', () => {
    const item = investigation({ title: 'Checkout latency' });
    const { rerender } = renderCard({ investigation: item, onClick: jest.fn(), isNew: true });

    expect(screen.getByTestId('investigationCardButton')).toHaveAttribute(
      'aria-label',
      'Checkout latency, new result'
    );

    rerender(
      <EuiProvider>
        <I18nProvider>
          <InvestigationCard investigation={item} onClick={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByTestId('investigationCardButton')).toHaveAttribute(
      'aria-label',
      'Checkout latency'
    );
  });

  it('keeps trailing actions outside the card button so they do not open the card', () => {
    const onClick = jest.fn();
    renderCard({
      investigation: investigation(),
      onClick,
      'data-ebt-action': 'viewCard',
      actions: (
        <button type="button" data-test-subj="cardAction">
          Action
        </button>
      ),
    });

    const cardButton = screen.getByTestId('investigationCardButton');
    expect(cardButton).not.toContainElement(screen.getByTestId('cardAction'));
    expect(cardButton).toHaveAttribute('data-ebt-action', 'viewCard');
    expect(screen.getByTestId('cardAction').closest('[data-ebt-action]')).toBeNull();

    fireEvent.click(screen.getByTestId('cardAction'));

    expect(onClick).not.toHaveBeenCalled();
  });

  it('reserves the measured width of the actions so they do not cover the age', () => {
    jest.mocked(useResizeObserver).mockReturnValue({ width: 184, height: 32 });

    renderCard({
      investigation: investigation(),
      actions: <button type="button">Action</button>,
    });

    expect(screen.getByTestId('investigationCardActionsSpacer')).toHaveStyleRule(
      'inline-size',
      '184px'
    );
  });
});
