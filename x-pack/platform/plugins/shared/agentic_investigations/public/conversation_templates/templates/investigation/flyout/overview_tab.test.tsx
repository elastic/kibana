/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { queryKeys as platformQueryKeys } from '@kbn/proposals-plugin/public';
import type { Conversation } from '@kbn/agent-builder-common';
import { createFlyoutGroupedAttachmentsRegistry } from '@kbn/agentic-investigations-common';
import { KibanaErrorBoundaryProvider } from '@kbn/shared-ux-error-boundary';
import type { Investigation, InvestigationProposalSummary } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { InvestigationOverview } from './overview_tab';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations', () => ({
  useCanManageInvestigations: () => true,
}));
jest.mock('../../../../evidence/evidence_view', () => ({
  EvidenceView: () => <div data-test-subj="evidenceView" />,
}));
const mockUseInvestigation = useInvestigation as jest.Mock;

const conversation = {
  id: 'conv-1',
  agent_id: 'nightshift.investigation',
  user: { username: 'elastic' },
  title: 'Checkout latency spike',
  created_at: '2026-07-28T14:00:00.000Z',
  updated_at: '2026-07-28T14:00:00.000Z',
  rounds: [],
  template_id: 'investigation',
  metadata: { status: 'open', summary: 'From the conversation' },
} as Conversation;

const groupedAttachments = createFlyoutGroupedAttachmentsRegistry();

const investigation: Investigation = {
  id: 'conv-1',
  title: 'Checkout latency spike',
  title_pending: false,
  created_at: '2026-07-28T14:00:00.000Z',
  updated_at: '2026-07-28T14:00:00.000Z',
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open', summary: 'Checkout p99 tripled.', verdict: 'A bad deploy.' },
  in_progress: false,
  subjects: [{ type: 'manual', id: 'conv-1', summary: 'Why is checkout slow?', created_at: 'x' }],
  impact: {
    summary: 'Checkout is degraded',
    entities: [{ id: 'checkout', name: 'checkout' }],
    created_at: 'x',
  },
  hypotheses: {
    hypotheses: [{ candidate: 'Bad deploy', confidence: 0.9, status: 'confirmed' }],
    created_at: 'x',
  },
  proposals: [],
};

/** An investigation an agent has just started on: nothing written yet. */
const emptyInvestigation: Investigation = {
  ...investigation,
  metadata: { status: 'open' },
  in_progress: true,
  subjects: [],
  impact: undefined,
  hypotheses: undefined,
};

const overviewElement = (
  overviewConversation: Conversation,
  queryClient: QueryClient,
  callout?: React.ComponentProps<typeof InvestigationOverview>['callout'],
  retry?: React.ComponentProps<typeof InvestigationOverview>['retry']
) => (
  <EuiProvider>
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <InvestigationOverview
          conversation={overviewConversation}
          groupedAttachments={groupedAttachments}
          proposedActionsContent={<div>Proposed rows</div>}
          callout={callout}
          retry={retry}
        />
      </QueryClientProvider>
    </I18nProvider>
  </EuiProvider>
);

const renderOverview = (
  overviewConversation: Conversation = conversation,
  queryClient: QueryClient = new QueryClient(),
  retry?: React.ComponentProps<typeof InvestigationOverview>['retry']
) => render(overviewElement(overviewConversation, queryClient, undefined, retry));

describe('InvestigationOverview', () => {
  it('hides a failed callout and shows a healthy callout when switching investigations', () => {
    mockUseInvestigation.mockReturnValue({ data: investigation });
    const queryClient = new QueryClient();
    const Callout = ({ investigationId }: { investigationId: string }) => {
      if (investigationId === conversation.id) {
        throw new Error('Callout failed to render');
      }
      return <div>Slack delivery warning</div>;
    };
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const { rerender } = render(overviewElement(conversation, queryClient, Callout), {
        wrapper: KibanaErrorBoundaryProvider,
      });

      expect(screen.queryByText('Unable to load page')).not.toBeInTheDocument();
      expect(screen.queryByText('Slack delivery warning')).not.toBeInTheDocument();
      expect(screen.getByText('Checkout p99 tripled.')).toBeVisible();
      expect(screen.getByText('A bad deploy.')).toBeVisible();

      rerender(overviewElement({ ...conversation, id: 'conv-2' }, queryClient, Callout));

      expect(screen.getByText('Slack delivery warning')).toBeVisible();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('renders the subjects, what happened, impact, conclusion, and hypothesis tree from the query API', () => {
    mockUseInvestigation.mockReturnValue({ data: investigation });

    renderOverview();

    expect(screen.getByText('Why is checkout slow?')).toBeInTheDocument();
    expect(screen.getByText('Checkout p99 tripled.')).toBeInTheDocument();
    expect(screen.getByText('Checkout is degraded')).toBeInTheDocument();
    expect(screen.getByText('A bad deploy.')).toBeInTheDocument();
    // The tree card replaces the hypotheses list.
    expect(screen.queryByTestId('investigationHypotheses')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationHypothesisTreeButton')).toHaveTextContent(
      '1 hypothesis analyzed'
    );
  });

  it('marks an automated trigger and exposes the automation from a more menu', () => {
    mockUseInvestigation.mockReturnValue({
      data: {
        ...investigation,
        subjects: [
          {
            type: 'alert',
            id: 'alert-1',
            via: { label: 'Payments alerts' },
            created_at: 'x',
          },
        ],
      },
    });

    renderOverview();

    expect(screen.getByTestId('investigationSubjectList')).toContainElement(
      screen.getByTestId('investigationSubjectMore')
    );
    expect(screen.getByTestId('investigationSubject-alert')).toHaveTextContent(
      'Trigger (automated) · Alert'
    );
    expect(screen.queryByText('Started by')).not.toBeInTheDocument();
  });

  it('shows no more menu for subjects without an automation', () => {
    mockUseInvestigation.mockReturnValue({ data: investigation });

    renderOverview();

    expect(screen.queryByTestId('investigationSubjectMore')).not.toBeInTheDocument();
  });

  it('leaves the hypothesis tree out without hypotheses', () => {
    mockUseInvestigation.mockReturnValue({ data: { ...investigation, hypotheses: undefined } });

    renderOverview();

    expect(screen.queryByTestId('investigationHypothesisTreeButton')).not.toBeInTheDocument();
  });

  it('shows only the failure when the run recorded nothing, and the output under it when it recorded some', () => {
    const failedRun = { ...investigation, last_run_status: 'failed' as const };
    mockUseInvestigation.mockReturnValue({
      data: { ...failedRun, metadata: { status: 'open' }, impact: undefined, subjects: [] },
    });
    const { unmount } = renderOverview();

    expect(screen.getByTestId('investigationFailureCallout-failed')).toBeInTheDocument();
    expect(screen.queryByText('Proposed rows')).not.toBeInTheDocument();
    unmount();

    mockUseInvestigation.mockReturnValue({ data: failedRun });
    renderOverview();

    expect(screen.getByTestId('investigationFailureCallout-incomplete')).toBeInTheDocument();
    expect(screen.getByText('Proposed rows')).toBeInTheDocument();
  });

  it.each([
    [
      'our words for a timeout, not the engine error',
      'timed_out' as const,
      'Workflow execution timed out',
      'The run took longer than its time limit.',
    ],
    [
      'the error a failed run recorded',
      'failed' as const,
      'Sandbox allocate failed',
      'Sandbox allocate failed',
    ],
  ])('gives %s', (_, lastRunStatus, failureReason, expected) => {
    mockUseInvestigation.mockReturnValue({
      data: { ...investigation, last_run_status: lastRunStatus, failure_reason: failureReason },
    });
    renderOverview();

    expect(screen.getByTestId('investigationFailureCalloutDetail')).toHaveTextContent(expected);
  });

  it('offers Retry only when a retry is registered, and runs it for the investigation', async () => {
    mockUseInvestigation.mockReturnValue({
      data: { ...investigation, last_run_status: 'timed_out' as const },
    });
    const { unmount } = renderOverview();
    expect(screen.queryByTestId('investigationFailureCalloutRetry')).not.toBeInTheDocument();
    unmount();

    const retry = jest.fn().mockResolvedValue(undefined);
    renderOverview(conversation, new QueryClient(), retry);
    fireEvent.click(screen.getByTestId('investigationFailureCalloutRetry'));

    await waitFor(() => expect(retry).toHaveBeenCalledWith('conv-1'));
  });

  it('falls back to the conversation when the investigation cannot be read', () => {
    mockUseInvestigation.mockReturnValue({ data: undefined });

    renderOverview();

    expect(screen.getByText('From the conversation')).toBeInTheDocument();
    expect(screen.queryByText('Impact')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationHypothesisTreeButton')).not.toBeInTheDocument();
  });

  describe('while an agent works on a just-started investigation', () => {
    const summary = { metadata: { status: 'open', summary: 'Checkout p99 tripled.' } };
    const triggerOnly = { ...emptyInvestigation, subjects: investigation.subjects };
    const runningConversation = { ...conversation, metadata: { status: 'open' } };

    it('shows "What\'s happened" as a skeleton above the trigger, and nothing else, when only the trigger is known', () => {
      mockUseInvestigation.mockReturnValue({ data: triggerOnly });

      renderOverview(runningConversation);

      expect(screen.getByText("What's happened")).toBeInTheDocument();
      expect(screen.getByTestId('investigationOverviewSummarySkeleton')).toBeInTheDocument();
      expect(screen.getByText('Why is checkout slow?')).toBeInTheDocument();
      expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
      expect(screen.queryByText('Proposed actions')).not.toBeInTheDocument();
      expect(screen.queryByText('Proposed rows')).not.toBeInTheDocument();
    });

    it('swaps the skeleton for the summary and puts a loading note under the trigger once the summary is written', () => {
      mockUseInvestigation.mockReturnValue({ data: { ...triggerOnly, ...summary } });

      renderOverview(runningConversation);

      expect(screen.getByText('Checkout p99 tripled.')).toBeInTheDocument();
      expect(screen.queryByTestId('investigationOverviewSummarySkeleton')).not.toBeInTheDocument();
      expect(screen.getByTestId('investigationOverviewLoadingSection')).toBeInTheDocument();
      expect(screen.queryByText('Proposed actions')).not.toBeInTheDocument();
    });

    it('shows the hypothesis tree under the loading note while findings are still missing', () => {
      mockUseInvestigation.mockReturnValue({
        data: { ...triggerOnly, ...summary, hypotheses: investigation.hypotheses },
      });

      renderOverview(runningConversation);

      const loadingSection = screen.getByTestId('investigationOverviewLoadingSection');
      const reasoning = screen.getByTestId('investigationOverviewReasoning');
      expect(loadingSection.compareDocumentPosition(reasoning)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
      expect(screen.queryByText('Proposed actions')).not.toBeInTheDocument();
    });

    it.each([
      ['an impact', { impact: investigation.impact }],
      ['a conclusion', { metadata: { status: 'open', verdict: 'A bad deploy.' } }],
    ])('ends the loading state and shows proposed actions once there is %s', (_, findings) => {
      mockUseInvestigation.mockReturnValue({ data: { ...triggerOnly, ...findings } });

      renderOverview(runningConversation);

      expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationOverviewSummarySkeleton')).not.toBeInTheDocument();
      expect(screen.getByText('Proposed actions')).toBeInTheDocument();
    });
  });

  it('renders no loading skeleton while an agent works on an investigation that has findings', () => {
    mockUseInvestigation.mockReturnValue({ data: { ...investigation, in_progress: true } });

    renderOverview();

    expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
  });

  it('renders no loading skeleton when an agent resumes after a proposed action is decided', () => {
    mockUseInvestigation.mockReturnValue({
      data: {
        ...emptyInvestigation,
        proposals: [
          {
            id: 'proposal-1',
            title: 'Roll back the deploy',
            comment: 'The deploy matches the start of the spike.',
            status: 'succeeded',
            impact: 'medium',
            confidence: 'high',
            created_at: 'x',
          },
        ],
      },
    });

    renderOverview({ ...conversation, metadata: { status: 'open' } });

    expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationOverviewSummarySkeleton')).not.toBeInTheDocument();
  });

  it('renders no loading skeleton once the investigation is no longer in progress', () => {
    mockUseInvestigation.mockReturnValue({ data: investigation });

    renderOverview();

    expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
    expect(screen.getByText('Proposed actions')).toBeInTheDocument();
  });

  it('keeps the proposed actions list when an agent resumes after a proposed action is decided', () => {
    mockUseInvestigation.mockReturnValue({
      data: {
        ...emptyInvestigation,
        proposals: [
          {
            id: 'proposal-1',
            title: 'Roll back the deploy',
            comment: 'The deploy matches the start of the spike.',
            status: 'succeeded',
            impact: 'medium',
            confidence: 'high',
            created_at: 'x',
          },
        ],
      },
    });

    renderOverview({ ...conversation, metadata: { status: 'open' } });

    expect(screen.getByText('Proposed rows')).toBeInTheDocument();
  });

  describe('proposed actions refresh', () => {
    const proposal: InvestigationProposalSummary = {
      id: 'proposal-1',
      title: 'Review the rule by hand',
      comment: 'No safe exception was found.',
      status: 'pending',
      impact: 'low',
      confidence: 'high',
      created_at: 'x',
    };

    const withProposals = (proposals?: InvestigationProposalSummary[]) => ({
      data: proposals && { ...investigation, hypotheses: undefined, proposals },
    });

    const renderAndPoll = (initial?: InvestigationProposalSummary[]) => {
      const queryClient = new QueryClient();
      const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
      mockUseInvestigation.mockReturnValue(withProposals(initial));
      const { rerender } = renderOverview(conversation, queryClient);
      const poll = (next?: InvestigationProposalSummary[]) => {
        mockUseInvestigation.mockReturnValue(withProposals(next));
        rerender(overviewElement(conversation, queryClient));
      };
      return { invalidateQueries, poll };
    };

    it('should refetch the proposed actions list when the investigation shows a new proposal', () => {
      const { invalidateQueries, poll } = renderAndPoll([]);

      poll([proposal]);

      expect(invalidateQueries).toHaveBeenCalledTimes(1);
      expect(invalidateQueries).toHaveBeenCalledWith(
        { queryKey: platformQueryKeys.proposals.forConversation('conv-1') },
        { cancelRefetch: false }
      );
    });

    it('should refetch the proposed actions list when a proposal changes status', () => {
      const { invalidateQueries, poll } = renderAndPoll([proposal]);

      poll([{ ...proposal, status: 'no_action' }]);

      expect(invalidateQueries).toHaveBeenCalledTimes(1);
    });

    it('should not refetch the proposed actions list when the proposals are unchanged', () => {
      const { invalidateQueries, poll } = renderAndPoll([proposal]);

      poll([{ ...proposal }]);

      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it('should not refetch the proposed actions list when the first investigation read arrives', () => {
      const { invalidateQueries, poll } = renderAndPoll(undefined);

      poll([proposal]);

      expect(invalidateQueries).not.toHaveBeenCalled();
    });
  });
});
