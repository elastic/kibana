/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import { hasTrailPanel } from './trail_panel_context';
import {
  alertsNode,
  batchNode,
  evidenceNode,
  investigationNode,
  outcomeNode,
  proposalNode,
  ruleNode,
} from './__fixtures__/trail_fixtures';

const unavailable = <T extends TrailNode>(node: T): T => ({
  ...node,
  status: 'unavailable',
  unavailableReason: 'evidence_unreadable',
});

describe('hasTrailPanel', () => {
  it('is true for the evidence of a run that is not unavailable', () => {
    expect(hasTrailPanel(evidenceNode())).toBe(true);
    expect(hasTrailPanel(evidenceNode({ status: 'in_progress' }))).toBe(true);
  });

  it('is false for unavailable evidence', () => {
    expect(hasTrailPanel(unavailable(evidenceNode()))).toBe(false);
  });

  it.each<[string, Parameters<typeof investigationNode>[1]]>([
    ['a summary', { summary: 'It found a login burst.' }],
    ['entities', { entities: [{ id: 'e1' }] }],
    ['events', { activity: { eventCount: 1, events: [] } }],
    [
      'everything',
      { summary: 's', entities: [{ id: 'e1' }], activity: { eventCount: 2, events: [] } },
    ],
  ])('is true for an Investigation with %s to read', (_name, details) => {
    expect(hasTrailPanel(investigationNode('inv-1', details))).toBe(true);
  });

  it.each<[string, Parameters<typeof investigationNode>[1]]>([
    ['nothing', {}],
    ['an empty summary', { summary: '' }],
    ['no entities', { entities: [] }],
    ['no events', { activity: { eventCount: 0, events: [] } }],
    ['only empty sections', { summary: '', entities: [], activity: { eventCount: 0, events: [] } }],
    [
      'only an unavailable reason',
      { detailsUnavailableReason: 'investigation_details_unreadable' },
    ],
  ])('is false for an Investigation with %s', (_name, details) => {
    expect(hasTrailPanel(investigationNode('inv-1', details))).toBe(false);
  });

  it('is false for an unavailable Investigation, whatever it carries', () => {
    expect(
      hasTrailPanel(
        unavailable(
          investigationNode('inv-1', {
            summary: 's',
            entities: [{ id: 'e1' }],
            activity: { eventCount: 2, events: [] },
          })
        )
      )
    ).toBe(false);
  });

  it('is false for every other node type', () => {
    [
      ruleNode(),
      alertsNode(),
      batchNode(),
      proposalNode('prop-1'),
      outcomeNode('k', 'no_action'),
    ].forEach((node) => expect(hasTrailPanel(node)).toBe(false));
  });
});
