/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConvertedDashboard } from '@kbn/isomer-lowering';

import { toDashboardComposition } from './to_composition';

const grid = { x: 0, y: 0, w: 24, h: 10 };

const converted: ConvertedDashboard = {
  id: 'dash',
  title: 'Traffic',
  diagnostics: [],
  panels: [
    {
      panelId: 'xy',
      title: 'Requests',
      grid,
      kind: 'xy',
      outcome: { status: 'converted', nodeType: 'xyChart' },
      node: { id: 'xy', type: 'xyChart' },
    },
    {
      panelId: 'search',
      title: 'Raw logs',
      grid,
      kind: 'search',
      outcome: { status: 'outside', reason: 'search panel' },
    },
    {
      panelId: 'bad',
      grid,
      kind: 'markdown',
      outcome: { status: 'converted', nodeType: 'markdown' },
      node: { id: 'bad', type: 'markdown', text: '' },
    },
  ],
};

describe('toDashboardComposition', () => {
  const href = 'https://kibana.example/app/dashboards#/view/dash';
  const {
    body: [{ type, title, panels }],
  } = toDashboardComposition(converted, {
    href,
    valid: (node) => (node.type === 'markdown' && node.text === '' ? 'text: empty' : undefined),
  });

  it('puts each panel’s node in its Kibana box on the charts pack’s grid', () => {
    expect({ type, title }).toEqual({ type: 'grid', title: 'Traffic' });
    expect(panels[0]).toEqual({
      id: 'xy',
      title: 'Requests',
      ...grid,
      node: { id: 'xy', type: 'xyChart' },
    });
  });

  it('gives panels without a node, or with an invalid one, a linked placeholder', () => {
    const link = { href, label: 'Open in Kibana' };
    expect(panels[1].node).toEqual({
      type: 'unsupported',
      title: 'Raw logs',
      reason: 'Not drawn: search panel.',
      link,
    });
    expect(panels[2].node).toEqual({
      type: 'unsupported',
      title: 'markdown',
      reason: 'Not drawn: invalid node (text: empty).',
      link,
    });
  });
});
