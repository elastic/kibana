/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import {
  useIsApprovingProposal,
  useIsDecliningProposal,
  useProposal,
} from '@kbn/proposals-plugin/public';
import type { ProposalWithMetadata } from '@kbn/proposals-common';
import type { InvestigationProposalSummary } from '../../../common/investigations/investigation';
import {
  HypothesisTreeActionsContext,
  HypothesisTreeNode,
  type HypothesisTreeFlowNode,
} from './hypothesis_tree_nodes';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { SubjectServices } from '../../subjects/attachments/subject_services';

jest.mock('@kbn/proposals-plugin/public');
// The flyout itself is covered by `subject_details_flyout.test.tsx`; here only the link's choice
// between opening it and following its href matters.
jest.mock('../../subjects/attachments/subject_details_flyout', () => ({
  SubjectDetailsFlyout: ({ alertId, onClose }: { alertId: string; onClose: () => void }) => (
    <div data-test-subj="subjectFlyoutStub">
      {alertId}
      <button type="button" data-test-subj="subjectFlyoutStubClose" onClick={onClose}>
        close
      </button>
    </div>
  ),
}));

const flags = { isSelected: false, isDimmed: false, isRunning: false, selectedActionIndex: null };

const renderNode = (
  data: HypothesisTreeFlowNode['data'],
  actions = {
    onSelectAction: jest.fn(),
    onSelectNode: jest.fn(),
    onShowMoreActions: jest.fn(),
    onShowFewerActions: jest.fn(),
    onToggleHypotheses: jest.fn(),
    onExpandHypotheses: jest.fn(),
    isHypothesesFocusTarget: jest.fn(() => false),
    onHypothesesFocusTargetFocused: jest.fn(),
  },
  services: SubjectServices = {},
  onParentClick?: () => void
) => {
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          <KibanaContextProvider services={services}>
            <HypothesisTreeActionsContext.Provider value={actions}>
              {/* React Flow selects a node from a click that bubbles up to it. */}
              <div role="presentation" onClick={onParentClick}>
                <HypothesisTreeNode
                  {...({ id: 'node', data } as NodeProps<HypothesisTreeFlowNode>)}
                />
              </div>
            </HypothesisTreeActionsContext.Provider>
          </KibanaContextProvider>
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );
  return actions;
};

const proposal = (id: string, title: string): InvestigationProposalSummary => ({
  id,
  title,
  comment: '',
  status: 'pending',
  impact: 'low',
  confidence: 'high',
  created_at: '2026-07-28T14:00:00.000Z',
});

const loadedProposals: Record<string, Partial<ProposalWithMetadata>> = {
  'p-1': { id: 'p-1', status: 'succeeded', decision: 'approved' },
  'p-2': { id: 'p-2', status: 'pending' },
};

describe('HypothesisTreeNode', () => {
  beforeEach(() => {
    jest
      .mocked(useProposal)
      .mockImplementation(
        (id) => ({ data: id ? loadedProposals[id] : undefined }) as ReturnType<typeof useProposal>
      );
    jest.mocked(useIsApprovingProposal).mockReturnValue(false);
    jest.mocked(useIsDecliningProposal).mockReturnValue(false);
  });

  it('names the trigger after its first subject and counts the others', () => {
    renderNode({
      kind: 'trigger',
      title: 'Checkout latency spike',
      subjects: [
        {
          type: 'alert',
          id: 'a-1',
          snapshot: { rule_name: 'Checkout p99 > 2s' },
          created_at: 'x',
        },
        { type: 'manual', id: 'q-1', summary: 'Why is checkout slow?', created_at: 'x' },
      ],
      ...flags,
    });

    const node = screen.getByTestId('investigationHypothesisTreeNode-trigger');
    expect(node).toHaveTextContent('Trigger · Alert');
    expect(node).toHaveTextContent('Checkout p99 > 2s');
    expect(node).toHaveTextContent('+1 more');
  });

  it('shows the emoji of a Slack trigger stored with shortcodes', async () => {
    renderNode({
      kind: 'trigger',
      title: 'Kibana ECH migration',
      subjects: [
        {
          type: 'slack_thread',
          id: 'team:T1/channel:C1/thread:1',
          summary:
            ':cloud-analytics-alert-prod: | :large_orange_circle: | Kibana ECH migration failed',
          created_at: 'x',
        },
      ],
      ...flags,
    });

    const node = screen.getByTestId('investigationHypothesisTreeNode-trigger');
    expect(node).not.toHaveTextContent(':large_orange_circle:');
    await waitFor(() => expect(node).toHaveTextContent('| 🟠 | Kibana ECH migration failed'));
    expect(node).not.toHaveTextContent(':cloud-analytics-alert-prod:');
  });

  it('links an alert trigger to the alert without selecting the node', () => {
    renderNode({
      kind: 'trigger',
      title: 'Checkout latency spike',
      subjects: [
        {
          type: 'alert',
          id: 'a-1',
          snapshot: { rule_name: 'Checkout p99 > 2s', url: '/app/observability/alerts/a-1' },
          created_at: 'x',
        },
      ],
      ...flags,
    });

    const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
    expect(link).toHaveTextContent('View alert');
    expect(link).toHaveAttribute('href', '/app/observability/alerts/a-1');
  });

  describe('an alert trigger whose source has a registered flyout', () => {
    const subject = {
      type: 'alert' as const,
      id: 'episode-1',
      snapshot: {
        source: 'elastic.example',
        url: '/app/observability/alerts/episode-1',
        data: { event_id: 'event-1' },
      },
      created_at: 'x',
    };
    const trigger = { kind: 'trigger' as const, title: 'x', subjects: [subject], ...flags };

    it('opens that flyout in place, without following the link or selecting the node', async () => {
      const actions = renderNode(trigger, undefined, { getAlertFlyout: () => () => null });

      const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
      const click = createEvent.click(link, { bubbles: true, cancelable: true });
      fireEvent(link, click);

      expect(click.defaultPrevented).toBe(true);
      expect(await screen.findByTestId('subjectFlyoutStub')).toHaveTextContent('episode-1');
      expect(actions.onSelectNode).not.toHaveBeenCalled();
    });

    it('keeps a click inside the flyout from reaching the node, as React bubbles it through the portal', async () => {
      const onParentClick = jest.fn();
      renderNode(trigger, undefined, { getAlertFlyout: () => () => null }, onParentClick);

      fireEvent.click(screen.getByTestId('investigationHypothesisTreeTriggerLink'));
      const flyout = await screen.findByTestId('subjectFlyoutStub');
      onParentClick.mockClear();
      fireEvent.click(flyout);

      expect(onParentClick).not.toHaveBeenCalled();
    });

    it('opens a flyout registered after the link rendered, since it decides when clicked', async () => {
      const registry: { flyout?: () => null } = {};
      renderNode(trigger, undefined, { getAlertFlyout: () => registry.flyout });

      registry.flyout = () => null;
      const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
      const click = createEvent.click(link, { bubbles: true, cancelable: true });
      fireEvent(link, click);

      expect(click.defaultPrevented).toBe(true);
      expect(await screen.findByTestId('subjectFlyoutStub')).toHaveTextContent('episode-1');
    });

    it('gives focus back to the link when the flyout closes', async () => {
      renderNode(trigger, undefined, { getAlertFlyout: () => () => null });

      const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
      link.focus();
      fireEvent.click(link);
      fireEvent.click(await screen.findByTestId('subjectFlyoutStubClose'));
      (document.activeElement as HTMLElement | null)?.blur();

      await waitFor(() => expect(link).toHaveFocus());
    });

    it('keeps following the link for a new-tab click', () => {
      renderNode(trigger, undefined, { getAlertFlyout: () => () => null });

      const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
      const click = createEvent.click(link, { bubbles: true, cancelable: true, metaKey: true });
      fireEvent(link, click);

      expect(click.defaultPrevented).toBe(false);
      expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();
    });

    it('keeps the link for alerts without a registered flyout, as before', () => {
      renderNode(
        { ...trigger, subjects: [{ ...subject, snapshot: { url: subject.snapshot.url } }] },
        undefined,
        { http: {} as never, getAlertFlyout: () => undefined }
      );

      const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
      const click = createEvent.click(link, { bubbles: true, cancelable: true });
      fireEvent(link, click);

      expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();
      expect(link).toHaveAttribute('href', '/app/observability/alerts/episode-1');
    });
  });

  it('links several alert triggers to the alerts list, filtered to them', async () => {
    const services = {
      share: {
        url: {
          locators: {
            get: (locatorId: string) => ({
              getUrl: async (params: object) => `/located/${locatorId}?${JSON.stringify(params)}`,
              navigate: jest.fn(),
            }),
          },
        },
      },
    } as unknown as SubjectServices;

    renderNode(
      {
        kind: 'trigger',
        title: 'Checkout latency spike',
        subjects: [
          {
            type: 'alert',
            id: 'a-1',
            snapshot: { rule_name: 'Checkout p99 > 2s' },
            created_at: 'x',
          },
          { type: 'alert', id: 'a-2', created_at: 'x' },
        ],
        ...flags,
      },
      undefined,
      services
    );

    // Several alerts have no title of their own, so the trigger is only its header.
    expect(screen.getByTestId('investigationHypothesisTreeNode-trigger')).toHaveTextContent(
      'Trigger · 2 alerts'
    );
    expect(screen.getByTestId('investigationHypothesisTreeNode-trigger')).not.toHaveTextContent(
      'Checkout p99 > 2s'
    );
    const link = await screen.findByTestId('investigationHypothesisTreeTriggerLink');
    expect(link).toHaveAttribute('aria-label', 'View 2 alerts');
    await waitFor(() => expect(link).toHaveAttribute('href'));
    expect(JSON.parse(link.getAttribute('href')!.split('?')[1]).filters).toEqual({
      queryString: 'alert.id: ("a-1" or "a-2") or kibana.alert.uuid: ("a-1" or "a-2")',
      status: 'all',
    });
  });

  it('keeps the card for several alerts mixed with other subjects, with the alerts list link', async () => {
    const services = {
      share: {
        url: {
          locators: {
            get: (locatorId: string) => ({
              getUrl: async (params: object) => `/located/${locatorId}?${JSON.stringify(params)}`,
              navigate: jest.fn(),
            }),
          },
        },
      },
    } as unknown as SubjectServices;
    renderNode(
      {
        kind: 'trigger',
        title: 'Checkout latency spike',
        subjects: [
          {
            type: 'alert',
            id: 'a-1',
            snapshot: { rule_name: 'Checkout p99 > 2s' },
            created_at: 'x',
          },
          { type: 'alert', id: 'a-2', created_at: 'x' },
          { type: 'manual', id: 'q-1', summary: 'Why is checkout slow?', created_at: 'x' },
        ],
        ...flags,
      },
      undefined,
      services
    );

    const node = screen.getByTestId('investigationHypothesisTreeNode-trigger');
    expect(node).toHaveTextContent('Trigger · Alert');
    expect(node).toHaveTextContent('Checkout p99 > 2s');
    expect(node).toHaveTextContent('+2 more');
    const link = await screen.findByTestId('investigationHypothesisTreeTriggerLink');
    expect(link).toHaveTextContent('View 2 alerts');
    await waitFor(() => expect(link).toHaveAttribute('href'));
    expect(JSON.parse(link.getAttribute('href')!.split('?')[1]).filters.queryString).toContain(
      '"a-1" or "a-2"'
    );
  });

  it('links a Slack trigger to the thread in a new tab', () => {
    renderNode({
      kind: 'trigger',
      title: 'Why is checkout slow?',
      subjects: [
        {
          type: 'slack_thread',
          id: 's-1',
          summary: 'Why is checkout slow?',
          slack: {
            channel: 'ops',
            thread_ts: '1.2',
            permalink: 'https://example.slack.com/archives/C1/p12',
          },
          created_at: 'x',
        },
      ],
      ...flags,
    });

    const link = screen.getByTestId('investigationHypothesisTreeTriggerLink');
    expect(link).toHaveTextContent('Open in Slack');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('does not link a subject without a link', () => {
    renderNode({
      kind: 'trigger',
      title: 'x',
      subjects: [{ type: 'alert', id: 'a-1', created_at: 'x' }],
      ...flags,
    });

    expect(screen.queryByTestId('investigationHypothesisTreeTriggerLink')).toBeNull();
  });

  it('falls back to the title for a trigger without subjects', () => {
    renderNode({ kind: 'trigger', title: 'Checkout latency spike', subjects: [], ...flags });

    expect(screen.getByTestId('investigationHypothesisTreeNode-trigger')).toHaveTextContent(
      'Checkout latency spike'
    );
  });

  it('heads a hypothesis with its status and confidence, and leaves its reason to the details', () => {
    renderNode({
      kind: 'hypothesis',
      index: 0,
      rowIndex: 0,
      isWinner: true,
      hypothesis: {
        candidate: 'Mapping gap',
        confidence: 0.9,
        status: 'confirmed',
        reason: 'Filters on `user_id` returned nothing.',
      },
      ...flags,
    });

    const node = screen.getByTestId('investigationHypothesisTreeNode-hypothesis');
    expect(node).toHaveTextContent('Confirmed · Confidence 90%');
    expect(node).toHaveTextContent('Mapping gap');
    expect(node).not.toHaveTextContent('user_id');
  });

  it.each([
    [true, 'Investigating', 'Unresolved'],
    [false, 'Unresolved', 'Investigating'],
  ])(
    'shows an open hypothesis as in progress only while the agent runs (running: %s)',
    (isRunning, shown, hidden) => {
      renderNode({
        kind: 'hypothesis',
        index: 0,
        rowIndex: 0,
        isWinner: false,
        hypothesis: { candidate: 'Pool leak', confidence: 0.4, status: 'investigating' },
        ...flags,
        isRunning,
      });

      const node = screen.getByTestId('investigationHypothesisTreeNode-hypothesis');
      expect(node).toHaveTextContent(shown);
      expect(node).not.toHaveTextContent(hidden);
      expect(node.querySelector('[role="progressbar"]') !== null).toBe(isRunning);
    }
  );

  it('summarizes a hidden row by status under the chip', () => {
    const chip = (isRowShown: boolean) => ({
      kind: 'hypotheses' as const,
      total: 3,
      counts: { confirmed: 1, dismissed: 2, investigating: 0 },
      isRowShown,
      ...flags,
    });
    renderNode(chip(false));

    const node = screen.getByTestId('investigationHypothesisTreeNode-hypotheses');
    expect(node).toHaveTextContent('Hypotheses');
    expect(screen.getByTestId('investigationHypothesisTreeStatusSummary')).toHaveTextContent(
      '1 confirmed · 2 dismissed'
    );
    // The label replaces the visible text, so it carries the counts too.
    expect(node).toHaveAttribute('aria-label', '3 hypotheses, 1 confirmed, 2 dismissed');

    cleanup();
    renderNode(chip(true));
    expect(screen.queryByTestId('investigationHypothesisTreeStatusSummary')).toBeNull();
    expect(screen.getByTestId('investigationHypothesisTreeNode-hypotheses')).toHaveAttribute(
      'aria-label',
      '3 hypotheses'
    );
  });

  it('hides or shows the row from the chip', () => {
    const actions = renderNode({
      kind: 'hypotheses',
      total: 8,
      counts: { confirmed: 1, dismissed: 7, investigating: 0 },
      isRowShown: true,
      ...flags,
    });

    const chip = screen.getByTestId('investigationHypothesisTreeNode-hypotheses');
    expect(chip).toHaveAttribute('aria-label', '8 hypotheses');
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(chip, { key: 'Enter' });
    expect(actions.onToggleHypotheses).toHaveBeenCalledTimes(1);
  });

  it('counts the hidden hypotheses on the collapsed chip and expands from the keyboard', () => {
    const actions = renderNode({ kind: 'moreHypotheses', hiddenCount: 5, ...flags });

    const chip = screen.getByTestId('investigationHypothesisTreeNode-moreHypotheses');
    expect(chip).toHaveTextContent('+5 more');
    expect(chip).toHaveAttribute('aria-label', 'Show 5 more hypotheses');
    expect(chip).toHaveAttribute('aria-expanded', 'false');

    fireEvent.keyDown(chip, { key: 'Enter' });
    expect(actions.onExpandHypotheses).toHaveBeenCalledTimes(1);
  });

  it('heads the conclusion with the confidence of the winning hypothesis', () => {
    renderNode({ kind: 'conclusion', conclusion: 'A bad deploy.', confidence: 0.87, ...flags });

    expect(screen.getByTestId('investigationHypothesisTreeNode-conclusion')).toHaveTextContent(
      'Conclusion · Confidence 87%'
    );
  });

  it('lists every proposed action and selects one on click', () => {
    const actions = renderNode({
      kind: 'actions',
      proposals: [proposal('p-1', 'Roll back'), proposal('p-2', 'Scale up')],
      shownCount: 2,
      isCollapsible: false,
      ...flags,
    });

    expect(screen.getByTestId('investigationHypothesisTreeAction-0')).toHaveTextContent(
      'Roll back'
    );
    expect(screen.getByTestId('investigationHypothesisTreeAction-1')).toHaveTextContent('Scale up');
    // Only the most confident action is recommended.
    expect(screen.getByTestId('investigationHypothesisTreeAction-0')).toHaveTextContent(
      'Recommended · High confidence'
    );
    expect(screen.getByTestId('investigationHypothesisTreeAction-1')).not.toHaveTextContent(
      'Recommended'
    );

    fireEvent.click(screen.getByTestId('investigationHypothesisTreeAction-1'));
    expect(actions.onSelectAction).toHaveBeenCalledWith(1);
  });

  it('folds a long list of proposed actions behind a button that reveals the next ones', () => {
    const onParentClick = jest.fn();
    const proposals = ['Roll back', 'Scale up', 'Restart', 'Page on-call', 'Open a ticket'].map(
      (title, index) => proposal(`p-${index}`, title)
    );
    const actions = renderNode(
      { kind: 'actions', proposals, shownCount: 3, isCollapsible: true, ...flags },
      undefined,
      undefined,
      onParentClick
    );

    expect(screen.getByTestId('investigationHypothesisTreeAction-2')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationHypothesisTreeAction-3')).not.toBeInTheDocument();
    const button = screen.getByTestId('investigationHypothesisTreeMoreActions');
    expect(button).toHaveTextContent('Show 2 more');
    expect(button).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(button);
    expect(actions.onShowMoreActions).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();
    expect(screen.queryByTestId('investigationHypothesisTreeFewerActions')).toBeNull();
  });

  it('offers to fold an unfolded list of proposed actions again', () => {
    const proposals = ['Roll back', 'Scale up', 'Restart', 'Page on-call', 'Open a ticket'].map(
      (title, index) => proposal(`p-${index}`, title)
    );
    const actions = renderNode({
      kind: 'actions',
      proposals,
      shownCount: 5,
      isCollapsible: true,
      ...flags,
    });

    expect(screen.getByTestId('investigationHypothesisTreeAction-4')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationHypothesisTreeMoreActions')).toBeNull();
    const button = screen.getByTestId('investigationHypothesisTreeFewerActions');
    expect(button).toHaveTextContent('Show less');
    fireEvent.click(button);
    expect(actions.onShowFewerActions).toHaveBeenCalledTimes(1);
  });

  it('offers both to reveal more and to fold a partly unfolded list of proposed actions', () => {
    const proposals = Array.from({ length: 7 }, (_, index) => proposal(`p-${index}`, `${index}`));
    renderNode({ kind: 'actions', proposals, shownCount: 6, isCollapsible: true, ...flags });

    expect(screen.getByTestId('investigationHypothesisTreeMoreActions')).toHaveTextContent(
      'Show 1 more'
    );
    expect(screen.getByTestId('investigationHypothesisTreeFewerActions')).toHaveTextContent(
      'Show less'
    );
  });

  it("shows each proposed action's status", () => {
    jest.mocked(useIsDecliningProposal).mockImplementation((id) => id === 'p-2');
    renderNode({
      kind: 'actions',
      proposals: [proposal('p-1', 'Roll back'), proposal('p-2', 'Scale up')],
      shownCount: 2,
      isCollapsible: false,
      ...flags,
    });

    expect(screen.getByTestId('investigationHypothesisTreeAction-0')).toHaveTextContent('Applied');
    expect(screen.getByTestId('investigationHypothesisTreeAction-1')).toHaveTextContent(
      'Declining'
    );
  });

  it('shows a proposed action awaiting a decision as needing review', () => {
    renderNode({
      kind: 'actions',
      proposals: [proposal('p-2', 'Scale up')],
      shownCount: 1,
      isCollapsible: false,
      ...flags,
    });

    expect(
      screen.getByTestId('investigationHypothesisTreeActionStatus-pending')
    ).toBeInTheDocument();
  });

  it('opens a node from the keyboard', () => {
    const actions = renderNode({
      kind: 'conclusion',
      conclusion: 'A bad deploy.',
      ...flags,
    });

    const node = screen.getByRole('button', { pressed: false });
    fireEvent.keyDown(node, { key: 'Enter' });
    fireEvent.keyDown(node, { key: ' ' });
    fireEvent.keyDown(node, { key: 'a' });
    expect(actions.onSelectNode).toHaveBeenCalledTimes(2);
    expect(actions.onSelectNode).toHaveBeenCalledWith('node');
  });

  it('leaves keys on a link inside a node to the link', () => {
    const actions = renderNode({
      kind: 'trigger',
      title: 'Checkout latency spike',
      subjects: [
        {
          type: 'alert',
          id: 'a-1',
          snapshot: { rule_name: 'Checkout p99 > 2s', url: '/app/observability/alerts/a-1' },
          created_at: 'x',
        },
      ],
      ...flags,
    });

    fireEvent.keyDown(screen.getByTestId('investigationHypothesisTreeTriggerLink'), {
      key: 'Enter',
    });
    expect(actions.onSelectNode).not.toHaveBeenCalled();
  });

  it('does not make the hypotheses chip a button without hypotheses', () => {
    renderNode({
      kind: 'hypotheses',
      total: 0,
      counts: { confirmed: 0, dismissed: 0, investigating: 0 },
      isRowShown: false,
      ...flags,
    });

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
