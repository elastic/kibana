/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import { getNodeContent } from './trail_node_content';
import { getNodeDetailCount, getNodeNoteCount } from './trail_node_layout';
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
  recordedInvestigationNode,
  reviewNode,
  ruleNode,
} from './__fixtures__/trail_fixtures';

const NODES: Array<[string, TrailNode]> = [
  ['detection_rule', ruleNode()],
  ['alerts', alertsNode()],
  ['triage_batch', batchNode()],
  ['evidence', evidenceNode()],
  ['classification', classificationNode([alertRef('a1')])],
  ['triage_decision', decisionNode('k', [alertRef('a1')])],
  ['investigation', investigationNode('inv-1')],
  ['proposal', proposalNode('prop-1')],
  ['proposal_creation', creationNode('creation-1')],
  ['review', reviewNode('review-1')],
  ['outcome', outcomeNode('k', 'no_action')],
  ['connector', connect('alerts', 'triaged_in', 'batch').node],
];

describe('getNodeContent details', () => {
  it.each(NODES)('the %s node has as many cells as its layout reserves', (_type, node) => {
    expect(getNodeContent(node).details).toHaveLength(getNodeDetailCount(node));
  });

  it('keeps the cell count when every detail is missing', () => {
    const bare = {
      ...batchNode(),
      details: { executionId: 'batch-exec-1' },
    } as TrailNode;

    expect(getNodeContent(bare).details).toHaveLength(getNodeDetailCount(bare));
    expect(
      getNodeContent(bare)
        .details.map(({ value }) => value)
        .slice(1)
    ).toEqual([undefined, undefined, undefined]);
  });

  it.each<[string, TrailNode, string[]]>([
    ['detection_rule', ruleNode(), ['ruleId', 'alerts']],
    ['alerts', alertsNode(), ['rule', 'severity', 'earlierAttempts']],
    ['triage_batch', batchNode(), ['status', 'duration', 'confidenceFloor', 'autonomy']],
    ['evidence', evidenceNode(), []],
    ['investigation', investigationNode('i'), ['status', 'alerts']],
    ['proposal', proposalNode('p'), ['status', 'category', 'confidence', 'expires']],
    ['proposal_creation', creationNode('c'), ['status', 'started', 'duration', 'triggeredBy']],
    ['review', reviewNode('r'), ['status']],
    ['outcome', outcomeNode('k', 'no_action'), ['alerts']],
  ])('the %s node shows its facts in this order', (_type, node, keys) => {
    expect(getNodeContent(node).details.map(({ key }) => key)).toEqual(keys);
  });

  describe('the evidence note', () => {
    it('is titled Evidence, with the rule name under it and the prevalence as its one headline', () => {
      const content = getNodeContent(evidenceNode());

      expect(content.title).toBe('Evidence');
      expect(content.subtitle).toBe('gcp processes');
      expect(content.details).toEqual([]);
      expect(content.notes).toEqual(['4 alerts, 1 source, 1 actor']);
    });

    it('has no details grid whatever the node holds', () => {
      const node = evidenceNode();

      expect(getNodeDetailCount(node)).toBe(0);
      expect(getNodeContent(node).details).toEqual([]);
      expect(getNodeContent({ ...node, details: { alerts: [], alertCount: 0 } }).details).toEqual(
        []
      );
    });

    it('words the headline in the singular for a count of one', () => {
      const node = evidenceNode();
      const content = getNodeContent({
        ...node,
        details: {
          ...node.details,
          alertCount: 1,
          prevalence: { totalAlerts: 1, uniqueSources: 1, uniqueActors: 1, topSources: [] },
        },
      });

      expect(content.notes).toEqual(['1 alert, 1 source, 1 actor']);
    });

    it('has no subtitle without a rule name, and says nothing it does not know', () => {
      const node = evidenceNode();
      const content = getNodeContent({
        ...node,
        details: { alerts: [], alertCount: 0 },
      });

      expect(content.subtitle).toBeUndefined();
      expect(content.notes).toEqual([]);
      expect(content.details).toEqual([]);
    });

    it('does not state a prevalence that has a count missing', () => {
      const node = evidenceNode();
      const prevalence = { totalAlerts: 4, uniqueSources: 1, topSources: [] };
      const content = getNodeContent({
        ...node,
        details: { ...node.details, prevalence: prevalence as never },
      });

      expect(content.notes).toEqual([]);
    });

    it('reads unavailable: no fact of it is stated, whatever its details hold', () => {
      const node = evidenceNode({
        status: 'unavailable',
        unavailableReason: 'evidence_unreadable',
      });
      const content = getNodeContent(node);

      expect(content.title).toBe('Evidence');
      expect(content.subtitle).toBeUndefined();
      expect(content.details).toEqual([]);
      expect(content.notes).toEqual([]);
      expect(getNodeNoteCount(node)).toBe(0);
    });

    it('reserves the headline line exactly when the node states a prevalence', () => {
      const node = evidenceNode();

      expect(getNodeNoteCount(node)).toBe(1);
      expect(getNodeNoteCount({ ...node, details: { alerts: [], alertCount: 0 } })).toBe(0);
    });
  });

  describe('the proposal creation card', () => {
    it('is titled "Proposal creation" with the workflow name as a readable subtitle and the raw id as its tooltip', () => {
      const content = getNodeContent(creationNode('c1'));

      expect(content.title).toBe('Proposal creation');
      expect(content.subtitle).toBe('Create AlertZero proposal');
      expect(content.subtitleTitle).toBe('system-create-alertzero-proposal');
    });

    it('shows a workflow it does not know by its raw id', () => {
      const node = creationNode('c1');
      const content = getNodeContent({
        ...node,
        details: { ...node.details, workflowId: 'some-other-workflow' },
      });

      expect(content.subtitle).toBe('some-other-workflow');
      expect(content.subtitleTitle).toBeUndefined();
    });

    it('shows the status, the start, the duration and the trigger as cells', () => {
      const content = getNodeContent(creationNode('c1'));

      expect(
        content.details.map(({ key, label, value, format }) => ({ key, label, value, format }))
      ).toEqual([
        { key: 'status', label: 'Status', value: 'Completed', format: undefined },
        {
          key: 'started',
          label: 'Started',
          value: '2026-11-22T10:23:09.757Z',
          format: 'dateTime',
        },
        { key: 'duration', label: 'Duration', value: '1 min 30 s', format: undefined },
        { key: 'triggeredBy', label: 'Triggered by', value: 'workflow-step', format: undefined },
      ]);
    });

    it('counts waiting_for_child as in progress, in its status cell', () => {
      const node = creationNode('c1', { status: 'in_progress' });
      const content = getNodeContent({
        ...node,
        details: { ...node.details, executionStatus: 'waiting_for_child' },
      });

      expect(content.details[0].value).toBe('In progress');
    });

    it('keeps its four cells, empty, when the run could not be read', () => {
      const content = getNodeContent(
        creationNode('c1', {
          status: 'unavailable',
          timestamp: undefined,
          details: { executionId: 'c1', workflowId: 'system-create-alertzero-proposal' },
        })
      );

      expect(content.details).toHaveLength(4);
      expect(content.details.map(({ value }) => value)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it('reads a long duration in hours, as a creator waits for the human review', () => {
      const node = creationNode('c1');
      const content = getNodeContent({
        ...node,
        details: { ...node.details, durationMs: 67_514_052 },
      });

      expect(content.details[2].value).toBe('18 h 45 min');
    });
  });

  it('the detection rule card is titled with the rule name and shows the rule id and the alert count', () => {
    const content = getNodeContent(ruleNode());

    expect(content.title).toBe('Suspicious Login');
    expect(content.subtitle).toBe('Detection rule');
    expect(content.details.map(({ key, label, value }) => ({ key, label, value }))).toEqual([
      { key: 'ruleId', label: 'Rule ID', value: 'rule-1' },
      { key: 'alerts', label: 'Alerts', value: '4 alerts' },
    ]);
  });

  it('the detection rule card shortens a long rule id and keeps the full id as the cell title', () => {
    const ruleId = '3f6a9c1e-77d2-4b0e-9a55-1c2d3e4f5a6b';
    const [ruleIdCell] = getNodeContent(
      ruleNode({ details: { ruleId, ruleName: 'Rule', alertCount: 2 } })
    ).details;

    expect(ruleIdCell.value).toBe('3f6a9c1e…');
    expect(ruleIdCell.title).toBe(ruleId);
  });

  it('the detection rule card falls back to a generic title when the rule has no name', () => {
    const content = getNodeContent(ruleNode({ details: { ruleId: 'rule-1', alertCount: 1 } }));

    expect(content.title).toBe('Detection rule');
    expect(content.subtitle).toBeUndefined();
    expect(content.details[0].value).toBe('rule-1');
    expect(content.details[1].value).toBe('1 alert');
  });

  it('the detection rule card has no rule id value or title when the rule id is unknown', () => {
    const [ruleIdCell, alertsCell] = getNodeContent(
      ruleNode({ details: { ruleName: 'Rule', alertCount: 1 } })
    ).details;

    expect(ruleIdCell.value).toBeUndefined();
    expect(ruleIdCell.title).toBeUndefined();
    expect(alertsCell.value).toBe('1 alert');
  });

  it('formats the severities from the most to the least severe', () => {
    const node = alertsNode({
      details: { ruleName: 'Rule', alertCount: 3, severities: { low: 1, critical: 1, high: 1 } },
    });

    expect(getNodeContent(node).details[1].value).toBe('Critical 1, High 1, Low 1');
  });

  it('translates the severities it knows and shows one it does not know as it is', () => {
    const node = alertsNode({
      details: {
        ruleName: 'Rule',
        alertCount: 5,
        severities: { medium: 2, urgent: 1, high: 2 },
      },
    });

    expect(getNodeContent(node).details[1].value).toBe('High 2, Medium 2, urgent 1');
  });

  it('formats a severity count with the locale grouping', () => {
    const node = alertsNode({
      details: { ruleName: 'Rule', alertCount: 1200, severities: { high: 1200 } },
    });

    expect(getNodeContent(node).details[1].value).toBe('High 1,200');
  });

  it('leaves the confidence range out of the classification subtitle when it is unknown', () => {
    const node = classificationNode([alertRef('a1')], {
      details: {
        verdict: 'false_positive',
        alertCount: 1,
        alerts: [alertRef('a1')],
        confidenceMin: undefined,
        confidenceMax: undefined,
      },
    });

    expect(getNodeContent(node).subtitle).toBe('1 alert');
  });

  it('puts the key fact of a group card in its subtitle', () => {
    expect(getNodeContent(classificationNode([alertRef('a1'), alertRef('a2')])).subtitle).toBe(
      '2 alerts · Confidence 0.57 to 0.93'
    );
    expect(getNodeContent(decisionNode('k', [alertRef('a1')])).subtitle).toBe('1 alert');
  });
});

describe('the investigation card', () => {
  const withActivity = (eventCount: number) => ({
    activity: { eventCount, events: [] },
  });
  const entitiesOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ id: `entity-${index}` }));

  it('keeps its grid and has one info line with the entities and the events of the real conversation', () => {
    const node = recordedInvestigationNode('b5f5fbcd');
    const content = getNodeContent(node);

    expect(content.title).toBe('Investigation');
    expect(content.notes).toEqual(['2 entities, 4 events']);
    expect(content.details.map(({ key, value }) => [key, value])).toEqual([
      ['status', 'open'],
      ['alerts', '2 alerts'],
    ]);
    expect(getNodeNoteCount(node)).toBe(1);
  });

  it.each<[string, number, number, string]>([
    ['one of each, in the singular', 1, 1, '1 entity, 1 event'],
    ['several of each, in the plural', 3, 20, '3 entities, 20 events'],
    ['one entity and several events', 1, 2, '1 entity, 2 events'],
    ['several entities and one event', 2, 1, '2 entities, 1 event'],
  ])('words %s', (_name, entities, events, line) => {
    const node = investigationNode('i', {
      entities: entitiesOf(entities),
      ...withActivity(events),
    });

    expect(getNodeContent(node).notes).toEqual([line]);
  });

  it('leaves the entities out when there are none, and the events out when there are none', () => {
    expect(
      getNodeContent(investigationNode('i', { entities: [], ...withActivity(3) })).notes
    ).toEqual(['3 events']);
    expect(
      getNodeContent(investigationNode('i', { entities: entitiesOf(2), ...withActivity(0) })).notes
    ).toEqual(['2 entities']);
    expect(getNodeContent(investigationNode('i', { entities: entitiesOf(2) })).notes).toEqual([
      '2 entities',
    ]);
    expect(getNodeContent(investigationNode('i', withActivity(1))).notes).toEqual(['1 event']);
  });

  it('has no note, and reserves no line, when it recorded neither entities nor events', () => {
    [
      investigationNode('i'),
      investigationNode('i', { entities: [], ...withActivity(0) }),
      // A summary alone is for the panel: the line counts entities and events only.
      investigationNode('i', { summary: 'Only a summary.' }),
    ].forEach((node) => {
      expect(getNodeContent(node).notes).toEqual([]);
      expect(getNodeNoteCount(node)).toBe(0);
    });
  });

  it('has no note when its details could not be read: the panel and the Summary say why', () => {
    const node = investigationNode('i', {
      summary: 'Stored summary.',
      detailsUnavailableReason: 'investigation_details_unreadable',
    });

    expect(getNodeContent(node).notes).toEqual([]);
    expect(getNodeNoteCount(node)).toBe(0);
  });

  it('has no note when the record is unavailable, whatever the node carries', () => {
    const node = recordedInvestigationNode(
      'i',
      {},
      { status: 'unavailable', unavailableReason: 'investigation_unreadable' }
    );

    expect(getNodeContent(node).notes).toEqual([]);
    expect(getNodeNoteCount(node)).toBe(0);
  });

  it('never has more notes than the layout reserves', () => {
    const node = recordedInvestigationNode('i');

    expect(getNodeContent(node).notes.length).toBeLessThanOrEqual(getNodeNoteCount(node));
  });

  it('reads counts of another shape as none', () => {
    const node = investigationNode('i', {
      entities: undefined,
      activity: { eventCount: Number.NaN, events: [] },
    });

    expect(getNodeContent(node).notes).toEqual([]);
    expect(getNodeNoteCount(node)).toBe(0);
  });
});

describe('getNodeContent notes', () => {
  const proposal = (
    details: Partial<Extract<TrailNode, { type: 'proposal' }>['details']>,
    status: TrailNode['status'] = 'in_progress'
  ) =>
    proposalNode('p', {
      status,
      details: { proposalId: 'p', rootProposalId: 'p', ...details },
    });

  it('lists the notes of a proposal in the order of the card', () => {
    const node = proposal(
      {
        proposalStatus: 'pending',
        expiresAt: '2000-01-01T00:00:00.000Z',
        openedByEarlierBatch: true,
        otherAlertCount: 1,
      },
      'pending_creation'
    );

    expect(getNodeContent(node).notes).toEqual([
      'The proposal does not exist yet: its review has not started.',
      'Opened by an earlier triage run.',
      '1 alert from other triage runs',
    ]);
  });

  it('puts the expiry in a date cell that keeps the raw value, with the past-expiry hint', () => {
    const past = proposal({ proposalStatus: 'pending', expiresAt: '2000-01-01T00:00:00.000Z' });
    const future = proposal({ proposalStatus: 'pending', expiresAt: '2999-01-01T00:00:00.000Z' });
    const approved = proposal({
      proposalStatus: 'approved',
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    const expires = (node: TrailNode) =>
      getNodeContent(node).details.find(({ key }) => key === 'expires');

    expect(expires(past)).toMatchObject({
      value: '2000-01-01T00:00:00.000Z',
      format: 'dateTime',
      hint: { text: 'Past expiry', description: 'Past its expiry time and still pending.' },
    });
    expect(expires(future)?.hint).toBeUndefined();
    expect(expires(approved)?.hint).toBeUndefined();
    expect(getNodeContent(past).notes).toEqual([]);
  });

  it('never has more notes than the layout reserves', () => {
    const node = proposal({
      proposalStatus: 'pending',
      expiresAt: '2000-01-01T00:00:00.000Z',
      openedByEarlierBatch: true,
      otherAlertCount: 1,
    });

    expect(getNodeContent(node).notes.length).toBeLessThanOrEqual(getNodeNoteCount(node));
    expect(getNodeContent(node, Date.parse('1999-01-01')).notes.length).toBeLessThanOrEqual(
      getNodeNoteCount(node)
    );
  });

  it('has no notes on any other node type, but the evidence card (its prevalence) and a recording Investigation', () => {
    NODES.filter(([type]) => type !== 'proposal' && type !== 'evidence').forEach(([, node]) => {
      expect(getNodeContent(node).notes).toEqual([]);
      expect(getNodeNoteCount(node)).toBe(0);
    });
  });
});
