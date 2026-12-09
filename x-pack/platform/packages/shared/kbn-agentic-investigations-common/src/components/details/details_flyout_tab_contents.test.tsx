/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { Investigation } from '../../types';
import {
  clearImpactDetailsRenderer,
  registerImpactDetailsRenderer,
} from '../impact/impact_details_renderer';
import {
  FlyoutGroupedAttachments,
  createFlyoutGroupedAttachmentsRegistry,
} from '../grouped_attachments';
import { OverviewTab } from './details_flyout_tab_contents';

const investigation = {
  id: 'investigation-1',
  template_id: 'investigation',
  title: 'Impossible travel',
  createdAt: '2026-09-01T10:00:00.000Z',
  worker_execution_ids: [],
  pendingProposalCount: 0,
  assignees: [],
  summary: 'A second sign-in replayed the same session cookie.',
  // Both fed the removed Impact table; neither should surface here any more.
  affectedSurface: 'cfo@corp',
  severity: 'high',
  events: [],
} satisfies Investigation;

const attachment: VersionedAttachment = {
  id: 'attachment-1',
  type: 'security.alert',
  versions: [{ version: 1, data: {}, created_at: '2026-09-01T10:00:00.000Z', content_hash: 'a' }],
  current_version: 1,
};

const groupedAttachments = createFlyoutGroupedAttachmentsRegistry();
groupedAttachments.register(FlyoutGroupedAttachments.ALERTS, ['security.alert'], () => (
  <li>Session cookie replayed</li>
));

const renderTab = ({
  attachments,
  investigationOverrides,
  proposedActionsContent,
  proposedActionsCount,
  isSummaryLoading,
  showLoadingSection,
  sections,
}: {
  attachments?: VersionedAttachment[];
  investigationOverrides?: Partial<Investigation>;
  proposedActionsContent?: React.ReactNode;
  proposedActionsCount?: React.ReactNode;
  isSummaryLoading?: boolean;
  showLoadingSection?: boolean;
  sections?: React.ComponentProps<typeof OverviewTab>['sections'];
} = {}) =>
  render(
    <OverviewTab
      investigation={{ ...investigation, ...investigationOverrides }}
      attachments={attachments}
      groupedAttachments={groupedAttachments}
      proposedActionsContent={proposedActionsContent}
      proposedActionsCount={proposedActionsCount}
      isSummaryLoading={isSummaryLoading}
      showLoadingSection={showLoadingSection}
      sections={sections}
    />
  );

describe('OverviewTab', () => {
  afterEach(() => {
    clearImpactDetailsRenderer();
  });

  it('shows the host-supplied count of proposals beside the "Proposed actions" heading', () => {
    renderTab({
      proposedActionsContent: <div>Rows</div>,
      proposedActionsCount: <span data-test-subj="count">3</span>,
    });

    const heading = screen.getByRole('heading', { name: 'Proposed actions' });
    expect(heading.closest('[class*="euiFlexGroup"]')).toContainElement(
      screen.getByTestId('count')
    );
  });

  it('renders the heading without a count when the host supplies none', () => {
    renderTab({ proposedActionsContent: <div>Rows</div> });

    expect(screen.getByRole('heading', { name: 'Proposed actions' })).toBeInTheDocument();
    expect(screen.queryByTestId('count')).not.toBeInTheDocument();
  });

  it('no longer renders the Impact table', () => {
    renderTab({ attachments: [attachment] });

    expect(screen.queryByText('Impact')).not.toBeInTheDocument();
    expect(screen.queryByText('Compromised')).not.toBeInTheDocument();
    expect(screen.queryByText('cfo@corp')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders a hidden impact attachment as its own section', () => {
    registerImpactDetailsRenderer(() => <div>Checkout failed for 30% of requests.</div>);

    renderTab({
      attachments: [
        {
          ...attachment,
          id: 'impact-1',
          type: 'investigation_impact',
          hidden: true,
        },
      ],
    });

    expect(screen.getByRole('heading', { name: 'Impact' })).toBeInTheDocument();
    expect(screen.getByText('Checkout failed for 30% of requests.')).toBeInTheDocument();
    expect(screen.queryByTestId('groupedAttachmentsSection')).not.toBeInTheDocument();
  });

  it('shows a host-supplied impact instead of the impact attachment, under one heading', () => {
    registerImpactDetailsRenderer(() => <div>from the attachment</div>);

    render(
      <OverviewTab
        investigation={investigation}
        attachments={[
          { ...attachment, id: 'impact-1', type: 'investigation_impact', hidden: true },
        ]}
        groupedAttachments={groupedAttachments}
        sections={{ impact: <span>from the query API</span> }}
      />
    );

    expect(screen.getAllByRole('heading', { name: 'Impact' })).toHaveLength(1);
    expect(screen.getByText('from the query API')).toBeInTheDocument();
    expect(screen.queryByText('from the attachment')).not.toBeInTheDocument();
  });

  it('puts the grouped attachments under the narrative, inside "What\'s happened"', () => {
    renderTab({ attachments: [attachment] });

    expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([
      "What's happened",
    ]);
    expect(screen.getByText('Session cookie replayed')).toBeInTheDocument();
  });

  it('omits the card when nothing is attached', () => {
    renderTab({ attachments: [] });

    expect(screen.queryByTestId('groupedAttachmentsSection')).not.toBeInTheDocument();
    expect(screen.getByText("What's happened")).toBeInTheDocument();
  });

  it('renders the card under the heading when there is no narrative', () => {
    renderTab({ attachments: [attachment], investigationOverrides: { summary: undefined } });

    expect(screen.getByText("What's happened")).toBeInTheDocument();
    expect(screen.getByTestId('groupedAttachmentsSection')).toBeInTheDocument();
  });

  it('renders the host sections in order and only those supplied', () => {
    render(
      <OverviewTab
        investigation={investigation}
        attachments={[attachment]}
        groupedAttachments={groupedAttachments}
        proposedActionsContent={<span>proposal</span>}
        sections={{
          subjects: <span>checkout alert</span>,
          impact: <span>checkout is down</span>,
          conclusion: 'A **bad** deploy.',
          reasoning: <span>hypothesis tree</span>,
        }}
      />
    );

    const headings = screen.getAllByRole('heading').map(({ textContent }) => textContent);
    expect(headings).toEqual(["What's happened", 'Impact', 'Conclusion', 'Proposed actions']);
    expect(screen.queryByRole('heading', { name: 'Subject' })).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationOverviewSubjects')).toHaveTextContent('checkout alert');
    expect(screen.getByTestId('groupedAttachmentsSection')).toBeInTheDocument();
    expect(screen.getByText('bad')).toBeInTheDocument();
    expect(screen.getByTestId('investigationOverviewReasoning')).toHaveTextContent(
      'hypothesis tree'
    );
  });

  it('renders a time tag in the conclusion as a time element', () => {
    render(
      <OverviewTab
        investigation={investigation}
        attachments={[]}
        groupedAttachments={groupedAttachments}
        sections={{ conclusion: 'Switched on at <time datetime="2020-11-24T17:20:00Z"></time>.' }}
      />
    );

    expect(screen.getByTestId('agenticInvestigationsMarkdownTime')).toBeInTheDocument();
  });

  it('keeps the reasoning mounted when a conclusion arrives', () => {
    const Reasoning = () => {
      const [isOpen, setIsOpen] = React.useState(false);
      return (
        <button type="button" onClick={() => setIsOpen(true)}>
          {isOpen ? 'tree open' : 'open tree'}
        </button>
      );
    };
    const renderWith = (conclusion?: string) => (
      <OverviewTab
        investigation={investigation}
        attachments={[]}
        groupedAttachments={groupedAttachments}
        sections={{ conclusion, reasoning: <Reasoning /> }}
      />
    );
    const { rerender } = render(renderWith());

    fireEvent.click(screen.getByRole('button', { name: 'open tree' }));
    rerender(renderWith('A bad deploy.'));

    expect(screen.getByText('Conclusion')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'tree open' })).toBeInTheDocument();
  });

  it('shows the reasoning without a heading while there is no conclusion', () => {
    render(
      <OverviewTab
        investigation={investigation}
        attachments={[]}
        groupedAttachments={groupedAttachments}
        sections={{ reasoning: <span>hypothesis tree</span> }}
      />
    );

    expect(screen.queryByText('Conclusion')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationOverviewReasoning')).toHaveTextContent(
      'hypothesis tree'
    );
  });

  it('leaves out the sections an investigation has no data for', () => {
    renderTab({ attachments: [] });

    expect(screen.queryByText('Subject')).not.toBeInTheDocument();
    expect(screen.queryByText('Impact')).not.toBeInTheDocument();
    expect(screen.queryByText('Conclusion')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationOverviewReasoning')).not.toBeInTheDocument();
  });

  it('renders no "What\'s happened" block without a narrative or attachments', () => {
    renderTab({ attachments: [], investigationOverrides: { summary: undefined } });

    expect(screen.queryByText("What's happened")).not.toBeInTheDocument();
  });

  it('shows a loading note and skeleton when the host asks for one', () => {
    renderTab({ showLoadingSection: true });

    expect(screen.getByTestId('investigationOverviewLoadingSection')).toBeInTheDocument();
    expect(
      screen.getByText('Still investigating. This flyout will update with new findings.')
    ).toBeInTheDocument();
  });

  it('puts the loading section above the reasoning', () => {
    renderTab({ showLoadingSection: true, sections: { reasoning: <div>Tree</div> } });

    const loadingSection = screen.getByTestId('investigationOverviewLoadingSection');
    expect(loadingSection.compareDocumentPosition(screen.getByText('Tree'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('shows a "What\'s happened" skeleton above the trigger while the summary loads', () => {
    renderTab({
      attachments: [],
      investigationOverrides: { summary: undefined },
      isSummaryLoading: true,
      sections: { subjects: <div>Trigger</div> },
    });

    expect(screen.getByText("What's happened")).toBeInTheDocument();
    const skeleton = screen.getByTestId('investigationOverviewSummarySkeleton');
    expect(skeleton.compareDocumentPosition(screen.getByText('Trigger'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
  });

  it.each([
    ['the summary loads', { isSummaryLoading: true }],
    ['findings load', { showLoadingSection: true }],
  ])('holds back the "Proposed actions" block while %s', (_, loading) => {
    renderTab({ proposedActionsContent: <div>Rows</div>, ...loading });

    expect(screen.queryByText('Proposed actions')).not.toBeInTheDocument();
    expect(screen.queryByText('Rows')).not.toBeInTheDocument();
  });

  it('shows the "Proposed actions" block when not loading', () => {
    renderTab({ proposedActionsContent: <div>Rows</div> });

    expect(screen.getByText('Proposed actions')).toBeInTheDocument();
    expect(screen.getByText('Rows')).toBeInTheDocument();
  });

  it('renders no loading skeleton otherwise', () => {
    renderTab({ showLoadingSection: false });

    expect(screen.queryByTestId('investigationOverviewLoadingSection')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationOverviewSummarySkeleton')).not.toBeInTheDocument();
  });
});
