/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_CONNECTOR_KIND_BY_LINK } from '@kbn/alertzero-common';
import type { TrailLinkKind, TrailNode } from '@kbn/alertzero-common';
import { GRAPH_CONNECTOR_LABELS } from '../translations';
import { getConnectorLabel } from './trail_connector_label';
import {
  alertRef,
  alertsNode,
  batchNode,
  classificationNode,
  connect,
  creationNode,
  decisionNode,
  investigationNode,
  outcomeNode,
  proposalNode,
  reviewNode,
  ruleNode,
} from './__fixtures__/trail_fixtures';

const verdictNode = (
  details: Partial<Extract<TrailNode, { type: 'classification' }>['details']> = {},
  verdict: Extract<TrailNode, { type: 'classification' }>['details']['verdict'] = 'false_positive'
) => {
  const base = classificationNode([alertRef('a1', verdict)]);
  return {
    ...base,
    details: {
      ...base.details,
      verdict,
      confidenceMin: undefined,
      confidenceMax: undefined,
      ...details,
    },
  };
};

const nodesById = (...nodes: TrailNode[]): ReadonlyMap<string, TrailNode> =>
  new Map(nodes.map((node) => [node.id, node]));

const decision = (confidenceFloor?: number) =>
  decisionNode('k', [alertRef('a1')], { confidenceFloor });

describe('getConnectorLabel', () => {
  it.each<[string, TrailNode[], ReturnType<typeof connect>, string]>([
    ['raised', [ruleNode(), alertsNode()], connect('rule', 'raised', 'alerts'), 'Raised'],
    [
      'triaged_in',
      [alertsNode(), batchNode()],
      connect('alerts', 'triaged_in', 'batch'),
      'Triaged by run',
    ],
    [
      'reviewed_by',
      [proposalNode('prop-1'), reviewNode('review-1')],
      connect('proposal:prop-1', 'reviewed_by', 'review:review-1'),
      'Reviewed by run',
    ],
    [
      'created',
      [creationNode('creation-1'), proposalNode('prop-1')],
      connect('creation:creation-1', 'created', 'proposal:prop-1'),
      'Created',
    ],
    [
      'classified_as with a confidence range',
      [batchNode(), verdictNode({ confidenceMin: 0.57, confidenceMax: 0.96 })],
      connect('batch', 'classified_as', 'class:false_positive'),
      'Classified: False positive (0.57–0.96)',
    ],
    [
      'classified_as with one confidence',
      [batchNode(), verdictNode({ confidenceMin: 0.96, confidenceMax: 0.96 }, 'true_positive')],
      connect('batch', 'classified_as', 'class:false_positive'),
      'Classified: True positive (0.96)',
    ],
    [
      'classified_as with only a minimum',
      [batchNode(), verdictNode({ confidenceMin: 0.5 }, 'inconclusive')],
      connect('batch', 'classified_as', 'class:false_positive'),
      'Classified: Inconclusive (0.5)',
    ],
    [
      'classified_as rounds the confidences like the cards do',
      [batchNode(), verdictNode({ confidenceMin: 0.5700000001, confidenceMax: 0.9600000002 })],
      connect('batch', 'classified_as', 'class:false_positive'),
      'Classified: False positive (0.57–0.96)',
    ],
    [
      'classified_as without a confidence',
      [batchNode(), verdictNode({}, 'no_verdict')],
      connect('batch', 'classified_as', 'class:false_positive'),
      'Classified: No verdict',
    ],
    [
      'evaluated with a floor',
      [verdictNode(), decision(0.85)],
      connect('class:false_positive', 'evaluated', 'decision:k'),
      'Evaluated vs floor 0.85',
    ],
    [
      'evaluated with a floor of zero',
      [verdictNode(), decision(0)],
      connect('class:false_positive', 'evaluated', 'decision:k'),
      'Evaluated vs floor 0',
    ],
    [
      'evaluated without a floor',
      [verdictNode(), decision(undefined)],
      connect('class:false_positive', 'evaluated', 'decision:k'),
      'Evaluated',
    ],
    [
      'recorded_in',
      [decision(0.85), investigationNode('inv-1')],
      connect('decision:k', 'recorded_in', 'investigation:inv-1'),
      'Recorded in Investigation',
    ],
    [
      'opened',
      [investigationNode('inv-1'), proposalNode('prop-1')],
      connect('investigation:inv-1', 'opened', 'proposal:prop-1'),
      'Proposed',
    ],
    [
      'resulted_in',
      [reviewNode('review-1'), outcomeNode('k', 'awaiting_decision')],
      connect('review:review-1', 'resulted_in', 'outcome:k'),
      'Resulted in',
    ],
  ])('%s', (_name, nodes, { node }, expected) => {
    expect(getConnectorLabel(node, nodesById(...nodes))).toBe(expected);
  });

  describe('the nine link kinds', () => {
    const linkKinds = Object.keys(TRAIL_CONNECTOR_KIND_BY_LINK) as TrailLinkKind[];

    it('are the original nine: evidence is a note, not a link', () => {
      expect([...linkKinds].sort()).toEqual([
        'classified_as',
        'created',
        'evaluated',
        'opened',
        'raised',
        'recorded_in',
        'resulted_in',
        'reviewed_by',
        'triaged_in',
      ]);
    });

    it('all read as a label of their own, never as the raw kind', () => {
      const [rule, alerts] = [ruleNode(), alertsNode()];
      const neighbours = nodesById(
        rule,
        alerts,
        batchNode(),
        verdictNode({ confidenceMin: 0.5, confidenceMax: 0.9 }),
        decision(0.85)
      );

      linkKinds.forEach((kind) => {
        const { node } = connect('rule', kind, 'class:false_positive');
        const label = getConnectorLabel(node, neighbours);

        expect(label).not.toBe(kind);
        expect(label).not.toBe('—');
      });
    });

    it('have a label in the table, but the one of classified_as, which words its verdict', () => {
      expect(Object.keys(GRAPH_CONNECTOR_LABELS).sort()).toEqual(
        linkKinds.filter((kind) => kind !== 'classified_as').sort()
      );
      expect(Object.keys(GRAPH_CONNECTOR_LABELS)).not.toContain('gathered');
    });
  });

  it('shows the raw link kind when the verdict node of a classification link is missing', () => {
    const { node } = connect('batch', 'classified_as', 'class:false_positive');

    expect(getConnectorLabel(node, nodesById(batchNode()))).toBe('classified_as');
  });

  it('shows the raw link kind when the target of a classification link is not a verdict node', () => {
    const { node } = connect('batch', 'classified_as', 'alerts');

    expect(getConnectorLabel(node, nodesById(batchNode(), alertsNode()))).toBe('classified_as');
  });

  it('evaluated reads as plain Evaluated when the decision node is missing', () => {
    const { node } = connect('class:false_positive', 'evaluated', 'decision:k');

    expect(getConnectorLabel(node, nodesById(verdictNode()))).toBe('Evaluated');
  });

  it('created reads as Created whatever its neighbours, even when both are missing', () => {
    const { node } = connect('creation:creation-1', 'created', 'proposal:prop-1');

    expect(getConnectorLabel(node, nodesById())).toBe('Created');
  });

  it('shows an unknown link kind as it is', () => {
    const { node } = connect('alerts', 'triaged_in', 'batch');
    const unknown = {
      ...node,
      details: { ...node.details, linkKind: 'teleported_to' },
    } as unknown as typeof node;

    expect(getConnectorLabel(unknown, nodesById())).toBe('teleported_to');
  });

  it('shows an em dash when the link kind is empty', () => {
    const { node } = connect('alerts', 'triaged_in', 'batch');
    const empty = { ...node, details: { ...node.details, linkKind: '' } } as unknown as typeof node;

    expect(getConnectorLabel(empty, nodesById())).toBe('—');
  });

  it('does not use the server title', () => {
    const { node } = connect('alerts', 'triaged_in', 'batch');

    expect(getConnectorLabel({ ...node, title: 'Server title' }, nodesById())).toBe(
      'Triaged by run'
    );
  });
});
