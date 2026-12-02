/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import { getNodeStyle } from './trail_node_style';
import type { NodeColor } from './trail_node_style';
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

const verdictNode = (verdict: string): TrailNode =>
  classificationNode([alertRef('a1')], {
    details: { verdict: verdict as never, alertCount: 1, alerts: [alertRef('a1')] },
  });

const outcomeOf = (outcome: string): TrailNode => outcomeNode('k', outcome as never) as TrailNode;

describe('getNodeStyle', () => {
  it.each<[string, TrailNode, string, NodeColor]>([
    ['detection_rule', ruleNode(), 'radar', 'primary'],
    ['alerts', alertsNode(), 'bell', 'danger'],
    ['triage_batch', batchNode(), 'play', 'primary'],
    ['evidence', evidenceNode(), 'documents', 'accentSecondary'],
    ['triage_decision', decisionNode('k', [alertRef('a1')]), 'routeSplit', 'accent'],
    ['investigation', investigationNode('inv-1'), 'folderOpen', 'primary'],
    ['proposal', proposalNode('prop-1'), 'flag', 'warning'],
    ['review', reviewNode('review-1'), 'check', 'primary'],
    ['proposal_creation', creationNode('creation-1'), 'plusCircle', 'accentSecondary'],
  ])('the %s node has the icon %s in %s', (_type, node, icon, color) => {
    expect(getNodeStyle(node)).toEqual({ icon, color });
  });

  it.each<[string, NodeColor]>([
    ['true_positive', 'danger'],
    ['false_positive', 'success'],
    ['inconclusive', 'warning'],
    ['no_verdict', 'subdued'],
  ])('a classification with the verdict %s is a shield in %s', (verdict, color) => {
    expect(getNodeStyle(verdictNode(verdict))).toEqual({ icon: 'shield', color });
  });

  it.each<[string, NodeColor]>([
    ['closed_as_false_positive', 'success'],
    ['awaiting_decision', 'warning'],
    ['expired', 'subdued'],
    ['dismissed', 'subdued'],
    ['no_action', 'subdued'],
    ['rejected', 'danger'],
    ['action_failed', 'danger'],
    ['triage_failed', 'danger'],
  ])('an outcome %s is a filled check circle in %s', (outcome, color) => {
    expect(getNodeStyle(outcomeOf(outcome))).toEqual({ icon: 'checkCircleFill', color });
  });

  it('falls back to a subdued question mark for an unknown node type', () => {
    expect(getNodeStyle({ ...alertsNode(), type: 'teleporter' } as unknown as TrailNode)).toEqual({
      icon: 'question',
      color: 'subdued',
    });
  });

  it('falls back to a subdued question mark for an unknown verdict and an unknown outcome', () => {
    expect(getNodeStyle(verdictNode('brand_new'))).toEqual({ icon: 'question', color: 'subdued' });
    expect(getNodeStyle(outcomeOf('brand_new'))).toEqual({ icon: 'question', color: 'subdued' });
  });

  it('is not fooled by an inherited property name used as a verdict or outcome', () => {
    expect(getNodeStyle(verdictNode('constructor'))).toEqual({
      icon: 'question',
      color: 'subdued',
    });
    expect(getNodeStyle(outcomeOf('toString'))).toEqual({ icon: 'question', color: 'subdued' });
  });

  it('gives a connector a subdued link: the graph draws it as a pill, only the generic card shows it', () => {
    const { node } = connect('alerts', 'triaged_in', 'batch');

    expect(getNodeStyle(node)).toEqual({ icon: 'link', color: 'subdued' });
  });

  it('gives the proposal creation node a color no other node type has', () => {
    const colorsOfOtherTypes = [
      ruleNode(),
      alertsNode(),
      batchNode(),
      decisionNode('k', [alertRef('a1')]),
      investigationNode('inv-1'),
      proposalNode('prop-1'),
      reviewNode('review-1'),
    ].map((node) => getNodeStyle(node).color);

    expect(colorsOfOtherTypes).not.toContain(getNodeStyle(creationNode('c1')).color);
  });

  it('depends only on node data', () => {
    const node = verdictNode('true_positive');

    expect(getNodeStyle({ ...node, id: 'another-id', title: 'Another title' })).toEqual(
      getNodeStyle(node)
    );
  });
});
