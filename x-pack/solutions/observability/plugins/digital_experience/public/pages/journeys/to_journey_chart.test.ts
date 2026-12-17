/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JOURNEY_OTHER_NODE_ID } from '../../../common/journeys';
import { journeyColumnTitle, toJourneyChart } from './to_journey_chart';

describe('toJourneyChart', () => {
  it('names the columns by their steps from the anchor and keeps the links between them', () => {
    const chart = toJourneyChart(
      {
        columns: [
          {
            offset: 0,
            sessions: 3,
            nodes: [{ id: 'page:/cart', step: { type: 'page', key: '/cart' }, sessions: 3 }],
          },
          {
            offset: 1,
            sessions: 3,
            nodes: [
              { id: 'page:/checkout', step: { type: 'page', key: '/checkout' }, sessions: 2 },
              { id: JOURNEY_OTHER_NODE_ID, sessions: 1, otherSteps: 2 },
            ],
          },
        ],
        links: [
          {
            sourceColumn: 0,
            source: 'page:/cart',
            targetColumn: 1,
            target: 'page:/checkout',
            sessions: 2,
          },
        ],
      },
      { direction: 'startsWith', hasAnchor: true }
    );

    expect(chart.columns).toEqual([
      {
        id: 'column-0',
        isAnchor: true,
        title: 'Start',
        value: 3,
        nodes: [{ id: 'page:/cart', type: 'page', kind: 'Viewed page', label: '/cart', value: 3 }],
      },
      {
        id: 'column-1',
        isAnchor: false,
        title: '1 step after',
        value: 3,
        nodes: [
          { id: 'page:/checkout', type: 'page', kind: 'Viewed page', label: '/checkout', value: 2 },
          {
            id: JOURNEY_OTHER_NODE_ID,
            kind: 'Other steps',
            label: '2 more steps',
            value: 1,
            isOther: true,
          },
        ],
      },
    ]);
    expect(chart.links).toEqual([
      {
        sourceColumn: 'column-0',
        source: 'page:/cart',
        targetColumn: 'column-1',
        target: 'page:/checkout',
        value: 2,
      },
    ]);
  });

  it('draws the sessions that ended as an exit node', () => {
    const chart = toJourneyChart(
      {
        columns: [
          { offset: 1, sessions: 2, nodes: [{ id: 'exit', sessions: 2, boundary: 'exit' }] },
        ],
        links: [],
      },
      { direction: 'startsWith', hasAnchor: true }
    );

    expect(chart.columns[0].nodes).toEqual([
      { id: 'exit', kind: 'Exit', label: 'Session ended', value: 2, boundary: 'exit' },
    ]);
  });

  it.each([
    [0, 'startsWith', true, 'Start'],
    [0, 'startsWith', false, 'Entry page'],
    [0, 'endsWith', true, 'End'],
    [0, 'endsWith', false, 'Exit page'],
    [2, 'startsWith', true, '2 steps after'],
    [-1, 'endsWith', true, '1 step before'],
    [-3, 'endsWith', false, '3 steps before'],
  ] as const)(
    'titles the column %p steps away %s, with an anchor: %p, as %p',
    (offset, direction, hasAnchor, title) => {
      expect(journeyColumnTitle(offset, { direction, hasAnchor })).toBe(title);
    }
  );
});
