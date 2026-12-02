/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, within } from '@testing-library/react';
import { TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { TrailNode } from '@kbn/alertzero-common';
import { GRAPH_UNAVAILABLE_REASON_LABELS } from '../translations';
import { TrailNodeCardContent } from './trail_node_card';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import {
  alertRef,
  alertsNode,
  batchNode,
  classificationNode,
  connect,
  creationNode,
  decisionNode,
  evidenceNode,
  investigationNode,
  outcomeNode,
  proposalNode,
  reviewNode,
  ruleNode,
} from './__fixtures__/trail_fixtures';

const renderCard = (node: TrailNode) => renderWithProviders(<TrailNodeCardContent node={node} />);

describe('trail_node_card', () => {
  it.each<[string, TrailNode, string, string, string]>([
    ['detection_rule', ruleNode(), 'Suspicious Login', 'Completed', 'Rule ID'],
    ['alerts', alertsNode(), 'Alerts', 'Completed', 'Suspicious Login'],
    ['triage_batch', batchNode(), 'Triage run', 'Completed', 'Confidence floor'],
    [
      'classification',
      classificationNode([alertRef('a1')]),
      'False positive',
      'Completed',
      'Confidence 0.57 to 0.93',
    ],
    [
      'triage_decision',
      decisionNode('k', [alertRef('a1')], { mode: 'mint' }),
      'Proposal candidate',
      'Completed',
      'A new proposal is opened for this group.',
    ],
    ['investigation', investigationNode('inv-1'), 'Investigation', 'Completed', 'Status'],
    ['proposal', proposalNode('prop-1'), 'Proposal', 'In progress', 'Status'],
    ['review', reviewNode('review-1'), 'Review run', 'In progress', 'Status'],
    [
      'proposal_creation',
      creationNode('creation-1'),
      'Proposal creation',
      'Completed',
      'Create AlertZero proposal',
    ],
    [
      'outcome',
      outcomeNode('k', 'closed_as_false_positive', 3),
      'Closed as false positive',
      'Completed',
      '3 alerts',
    ],
  ])(
    'shows title, status badge and the key fact for each node type (%s)',
    (type, node, title, status, fact) => {
      renderCard(node);

      expect(screen.getByTestId(`trailNode-${type}`)).toBeInTheDocument();
      expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent(title);
      expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent(status);
      expect(screen.getByTestId(`trailNode-${type}`)).toHaveTextContent(fact);
    }
  );

  // Each key fact of a node is a cell with a label and a value in the details grid.
  it.each<[string, TrailNode, string, string, string]>([
    ['batch floor', batchNode(), 'confidenceFloor', 'Confidence floor', '0.85'],
    ['batch autonomy', batchNode(), 'autonomy', 'Autonomy', 'auto'],
    ['batch duration', batchNode(), 'duration', 'Duration', '1 min 5 s'],
    ['investigation status', investigationNode('inv-1'), 'status', 'Status', 'open'],
    ['investigation alerts', investigationNode('inv-1'), 'alerts', 'Alerts', '2 alerts'],
    ['proposal status', proposalNode('prop-1'), 'status', 'Status', 'pending'],
    ['proposal category', proposalNode('prop-1'), 'category', 'Category', 'false_positive'],
    ['review status', reviewNode('review-1'), 'status', 'Status', 'In progress'],
    [
      'outcome alerts',
      outcomeNode('k', 'closed_as_false_positive', 3),
      'alerts',
      'Alerts',
      '3 alerts',
    ],
    ['rule node rule id', ruleNode(), 'ruleId', 'Rule ID', 'rule-1'],
    ['rule node alerts', ruleNode(), 'alerts', 'Alerts', '4 alerts'],
    ['alerts rule', alertsNode(), 'rule', 'Rule', 'Suspicious Login'],
    ['alerts severity', alertsNode(), 'severity', 'Severity', 'High 3, Low 1'],
    [
      'alerts earlier attempts',
      alertsNode({
        details: { ruleName: 'Rule', alertCount: 1, severities: {}, earlierAttempts: 2 },
      }),
      'earlierAttempts',
      'Earlier attempts',
      '2',
    ],
  ])('shows the %s as a labelled detail cell', (_name, node, key, label, value) => {
    renderCard(node);

    const cell = screen.getByTestId(`trailNodeDetail-${key}`);
    expect(cell).toHaveTextContent(label);
    expect(within(cell).getByTestId('trailNodeDetailValue')).toHaveTextContent(value);
  });

  it('the detection rule card shows the rule name, its subtitle and the rule id with its full id as the tooltip', () => {
    const ruleId = '3f6a9c1e-77d2-4b0e-9a55-1c2d3e4f5a6b';
    renderCard(ruleNode({ details: { ruleId, ruleName: 'Login', alertCount: 2 } }));

    expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Login');
    expect(screen.getByTestId('trailNodeSubtitle')).toHaveTextContent('Detection rule');
    const value = within(screen.getByTestId('trailNodeDetail-ruleId')).getByTestId(
      'trailNodeDetailValue'
    );
    expect(value).toHaveTextContent('3f6a9c1e…');
    expect(value).toHaveAttribute('title', ruleId);
  });

  it('the detection rule card without a name shows the generic title once and no subtitle', () => {
    renderCard(ruleNode({ details: { ruleId: 'rule-1', alertCount: 1 } }));

    expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Detection rule');
    expect(screen.queryByTestId('trailNodeSubtitle')).not.toBeInTheDocument();
  });

  it('the detection rule card shows an em dash for an unknown rule id', () => {
    renderCard(ruleNode({ details: { ruleName: 'Login', alertCount: 2 } }));

    expect(
      within(screen.getByTestId('trailNodeDetail-ruleId')).getByTestId('trailNodeDetailValue')
    ).toHaveTextContent('—');
  });

  it('a connector node renders through the generic card without throwing', () => {
    const { node } = connect('investigation:inv-1', 'opened', 'proposal:prop-1', 'pending');

    renderCard(node);

    expect(screen.getByTestId('trailNode-connector')).toBeInTheDocument();
    expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Connector');
    expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent('In progress');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('does not show the server title', () => {
    renderCard({ ...batchNode(), title: 'Server batch title' });

    expect(screen.queryByText('Server batch title')).not.toBeInTheDocument();
  });

  describe('the evidence note card', () => {
    const HOSTILE_HTML = '<img src=x onerror=alert(1)>';

    it('is a compact card: the title, the rule under it and one headline line, and no link', () => {
      renderCard(evidenceNode());

      expect(screen.getByTestId('trailNode-evidence')).toBeInTheDocument();
      expect(screen.getByTestId('trailNodeIconBox')).toBeInTheDocument();
      expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Evidence');
      expect(screen.getByTestId('trailNodeSubtitle')).toHaveTextContent('gcp processes');
      expect(screen.getAllByTestId('trailNodeNote')).toHaveLength(1);
      expect(screen.getByTestId('trailNodeNote')).toHaveTextContent('4 alerts, 1 source, 1 actor');
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('has no details grid and no cell of it', () => {
      renderCard(evidenceNode());

      expect(screen.queryByTestId('trailNodeDetails')).not.toBeInTheDocument();
      expect(screen.queryByTestId(/^trailNodeDetail-/)).not.toBeInTheDocument();
    });

    it('has no status badge while it is available', () => {
      renderCard(evidenceNode());

      expect(screen.queryByTestId('trailNodeStatus')).not.toBeInTheDocument();
    });

    it('shows the badge and the reason of an unavailable note, and states no fact', () => {
      renderCard(
        evidenceNode({ status: 'unavailable', unavailableReason: 'evidence_not_recorded' })
      );

      expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent('Unavailable');
      expect(screen.getByTestId('trailNodeUnavailableReason')).toHaveTextContent(
        'No evidence is recorded for this run'
      );
      expect(screen.queryByTestId('trailNodeSubtitle')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeNote')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeDetails')).not.toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('renders nothing for the pieces it does not have', () => {
      renderCard(evidenceNode({ details: { alerts: [], alertCount: 0 } }));

      expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Evidence');
      expect(screen.queryByTestId('trailNodeSubtitle')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeNote')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeNotes')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeStatus')).not.toBeInTheDocument();
    });

    it('shows the text of the rule as it is: hostile markup stays literal', () => {
      const node = evidenceNode();
      const { container } = renderCard(
        evidenceNode({
          details: { ...node.details, rule: { name: HOSTILE_HTML, severity: 'high' } },
        })
      );

      expect(screen.getByTestId('trailNodeSubtitle')).toHaveTextContent(HOSTILE_HTML);
      expect(container.querySelector('img')).toBeNull();
    });

    it('does not use the server title', () => {
      renderCard(evidenceNode({ title: 'Server evidence title' }));

      expect(screen.queryByText('Server evidence title')).not.toBeInTheDocument();
    });
  });

  it('an unavailable node shows its reason and no link', () => {
    renderCard({
      ...investigationNode('inv-1'),
      status: 'unavailable',
      unavailableReason: 'investigation_unreadable',
    });

    expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent('Unavailable');
    expect(screen.getByTestId('trailNodeUnavailableReason')).toHaveTextContent(
      'The Investigation could not be read'
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  describe('unavailable reason codes', () => {
    const showsReason = (unavailableReason: string, unavailableDetail?: string) => {
      renderCard({
        ...investigationNode('inv-1'),
        status: 'unavailable',
        unavailableReason,
        unavailableDetail,
      });
      return screen.getByTestId('trailNodeUnavailableReason');
    };

    it.each<[string, string]>([
      ['review_not_loaded', 'The review run was not loaded'],
      ['review_not_found', 'The review run was not found or you cannot access it'],
      ['review_unreadable', 'The review run could not be read'],
      [
        'creation_not_found',
        'The run that created the proposal was not found or you cannot access it',
      ],
      ['creation_unreadable', 'The run that created the proposal could not be read'],
      ['no_investigation_recorded', 'No Investigation is recorded on the alerts'],
      ['investigation_not_loaded', 'The Investigation was not loaded'],
      ['investigation_not_found', 'The Investigation was not found or you cannot access it'],
      ['investigation_unreadable', 'The Investigation could not be read'],
      ['no_proposal_recorded', 'No proposal is recorded on the alerts'],
      ['proposals_truncated', 'Too many proposals to look up at once'],
      ['proposals_unreadable', 'The proposals could not be read'],
      ['evidence_not_recorded', 'No evidence is recorded for this run'],
      ['evidence_not_found', 'The evidence was not found or you cannot access it'],
      ['evidence_unreadable', 'The evidence could not be read'],
      ['investigation_details_unreadable', "The investigation's details could not be read."],
      [
        'investigation_details_not_loaded',
        'The details of this investigation were not loaded: only the first investigations of a trail are read.',
      ],
    ])('maps %s to its sentence', (code, sentence) => {
      expect(showsReason(code)).toHaveTextContent(sentence);
    });

    it('has a sentence for every code the server defines', () => {
      const withoutDetail = new Set(Object.keys(GRAPH_UNAVAILABLE_REASON_LABELS));
      const defined = Object.values(TRAIL_NODE_UNAVAILABLE_REASONS).filter(
        (code) => !code.startsWith('unrecognized_')
      );
      expect([...withoutDetail].sort()).toEqual([...defined].sort());
    });

    it.each<[string, string]>([
      ['unrecognized_execution_status', 'Unrecognized execution status "weird"'],
      ['unrecognized_proposal_status', 'Unrecognized proposal status "weird"'],
    ])('maps %s with its detail into the sentence', (code, sentence) => {
      expect(showsReason(code, 'weird')).toHaveTextContent(sentence);
    });

    it.each<[string, string]>([
      ['unrecognized_execution_status', 'Unrecognized execution status'],
      ['unrecognized_proposal_status', 'Unrecognized proposal status'],
    ])('maps %s without a detail to the sentence without a value', (code, sentence) => {
      expect(showsReason(code).textContent).toBe(sentence);
    });

    it('renders a code it does not know raw', () => {
      expect(showsReason('brand_new_reason').textContent).toBe('brand_new_reason');
    });

    it('does not render the reason of an available node', () => {
      renderCard({ ...investigationNode('inv-1'), unavailableReason: 'review_not_loaded' });

      expect(screen.queryByTestId('trailNodeUnavailableReason')).not.toBeInTheDocument();
    });
  });

  describe('links built in the UI', () => {
    it('links the batch to its workflow execution', () => {
      renderCard(batchNode());

      expect(screen.getByRole('link', { name: /Triage run/ })).toHaveAttribute(
        'href',
        '/app/workflows/system-security-floor-alert-triage-batch?tab=executions&executionId=batch-exec-1'
      );
    });

    it('links the review to its workflow execution, under the workflow of the run it shows', () => {
      renderCard(reviewNode('review-1'));

      expect(screen.getByRole('link', { name: /Review run/ })).toHaveAttribute(
        'href',
        '/app/workflows/system-create-proposal?tab=executions&executionId=review-1'
      );
    });

    it('does not link a review whose workflow is unknown, rather than a wrong workflow page', () => {
      const node = reviewNode('review-1');
      renderCard({ ...node, details: { executionId: 'review-1', executionStatus: 'completed' } });

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('links the proposal creation run to its workflow execution, under its own workflow', () => {
      renderCard(creationNode('creation-1'));

      expect(screen.getByRole('link', { name: /Proposal creation/ })).toHaveAttribute(
        'href',
        '/app/workflows/system-create-alertzero-proposal?tab=executions&executionId=creation-1'
      );
    });

    it('encodes the ids of the proposal creation link', () => {
      const node = creationNode('creation/1');
      renderCard({ ...node, details: { ...node.details, workflowId: 'wf id' } });

      expect(screen.getByRole('link', { name: /Proposal creation/ })).toHaveAttribute(
        'href',
        '/app/workflows/wf%20id?tab=executions&executionId=creation%2F1'
      );
    });

    it('does not link an unavailable proposal creation run, and says why', () => {
      renderCard(
        creationNode('creation-1', {
          status: 'unavailable',
          unavailableReason: 'creation_not_found',
        })
      );

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.getByTestId('trailNodeUnavailableReason')).toHaveTextContent(
        'The run that created the proposal was not found or you cannot access it'
      );
    });

    it('does not link the proposal creation run when managed workflows are hidden', () => {
      renderWithProviders(<TrailNodeCardContent node={creationNode('creation-1')} />, {
        showManagedWorkflows: false,
      });

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('does not link an execution when managed workflows are hidden or unreadable', () => {
      renderWithProviders(<TrailNodeCardContent node={batchNode()} />, {
        showManagedWorkflows: false,
      });
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('links the investigation to its Agent Builder conversation', () => {
      renderCard(investigationNode('inv-1'));

      expect(screen.getByRole('link', { name: /Investigation/ })).toHaveAttribute(
        'href',
        expect.stringContaining('/app/agent_builder/conversations/inv-1')
      );
    });

    it('links the detection rule title to the Security rule details page', () => {
      renderCard(ruleNode({ details: { ruleId: 'rule/1', ruleName: 'Login', alertCount: 1 } }));

      expect(screen.getByRole('link', { name: /Login/ })).toHaveAttribute(
        'href',
        '/app/securitySolutionUI/rules/id/rule%2F1'
      );
    });

    it('does not link a detection rule whose id is unknown', () => {
      renderCard(ruleNode({ details: { ruleName: 'Login', alertCount: 1 } }));

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('skips a link when the id is empty', () => {
      renderCard(investigationNode('', { conversationId: '' }));

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      renderCard({ ...reviewNode(''), id: 'review:' });
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });

  describe('proposal creation', () => {
    it('shows the workflow name with the raw workflow id as its tooltip, and the details grid', () => {
      renderCard(creationNode('creation-1'));

      const subtitle = screen.getByTestId('trailNodeSubtitle');
      expect(subtitle).toHaveTextContent('Create AlertZero proposal');
      expect(subtitle).toHaveAttribute('title', 'system-create-alertzero-proposal');
      const card = screen.getByTestId('trailNode-proposal_creation');
      expect(within(card).getByTestId('trailNodeDetail-status')).toHaveTextContent('Completed');
      expect(within(card).getByTestId('trailNodeDetail-started')).toHaveTextContent('Started');
      expect(within(card).getByTestId('trailNodeDetail-duration')).toHaveTextContent('1 min 30 s');
      expect(within(card).getByTestId('trailNodeDetail-triggeredBy')).toHaveTextContent(
        'workflow-step'
      );
    });

    it('shows a creator that waits for its child as In progress', () => {
      const node = creationNode('creation-1', { status: 'in_progress' });
      renderCard({ ...node, details: { ...node.details, executionStatus: 'waiting_for_child' } });

      expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent('In progress');
      expect(screen.getByTestId('trailNodeDetail-status')).toHaveTextContent('In progress');
    });
  });

  describe('proposal', () => {
    it('says the proposal does not exist yet for a pending_creation node', () => {
      renderCard(
        proposalNode('prop-1', {
          status: 'pending_creation',
          details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
        })
      );

      expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent('Not created yet');
      expect(screen.getByTestId('trailNode-proposal')).toHaveTextContent(
        'The proposal does not exist yet: its review has not started.'
      );
    });

    it('notes a pending proposal that is past its expiry', () => {
      renderCard(
        proposalNode('prop-1', {
          details: {
            proposalId: 'prop-1',
            rootProposalId: 'prop-1',
            proposalStatus: 'pending',
            expiresAt: '2000-01-01T00:00:00.000Z',
          },
        })
      );

      // The hint is short, in the Expires cell; the full sentence is its tooltip.
      const hint = within(screen.getByTestId('trailNodeDetail-expires')).getByTestId(
        'trailNodeDetailHint'
      );
      expect(hint).toHaveTextContent('Past expiry');
      expect(hint).toHaveAttribute('title', 'Past its expiry time and still pending.');
    });

    it('does not note expiry for an approved proposal or a future expiry', () => {
      renderCard(
        proposalNode('prop-1', {
          details: {
            proposalId: 'prop-1',
            rootProposalId: 'prop-1',
            proposalStatus: 'approved',
            expiresAt: '2000-01-01T00:00:00.000Z',
          },
        })
      );
      expect(screen.queryByText(/Past (its )?expiry/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeDetailHint')).not.toBeInTheDocument();
    });

    it('says when an earlier batch opened the proposal', () => {
      renderCard(
        proposalNode('prop-1', {
          details: {
            proposalId: 'prop-1',
            rootProposalId: 'prop-1',
            proposalStatus: 'pending',
            openedByEarlierBatch: true,
          },
        })
      );

      expect(screen.getByTestId('trailNode-proposal')).toHaveTextContent(
        'Opened by an earlier triage run.'
      );
    });
  });

  describe('outcomes and unknown values', () => {
    it('does not claim that nobody has decided for awaiting_decision', () => {
      renderCard(outcomeNode('k', 'awaiting_decision'));

      const title = screen.getByTestId('trailNodeTitle');
      expect(title).toHaveTextContent('In progress: awaiting decision or action');
      expect(title.textContent).not.toMatch(/no one|nobody|undecided/i);
    });

    it('labels the rejected outcome', () => {
      renderCard(outcomeNode('k', 'rejected'));

      expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Proposal rejected');
    });

    it('an unknown outcome renders its raw value without throwing', () => {
      renderCard({
        ...outcomeNode('k', 'closed_as_false_positive'),
        details: { outcome: 'brand_new_outcome' as never, alertCount: 1, groupId: 'k' },
      });

      expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('brand_new_outcome');
    });

    it('renders an unknown node status and execution status as raw values', () => {
      renderCard({
        ...reviewNode('review-1'),
        status: 'weird' as never,
        details: { executionId: 'review-1', executionStatus: 'half_done' },
      });

      expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent('weird');
      expect(
        within(screen.getByTestId('trailNodeDetail-status')).getByTestId('trailNodeDetailValue')
      ).toHaveTextContent('half_done');
    });
  });
});
