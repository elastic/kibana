/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  JOURNEY_CONTINUES_NODE_ID,
  JOURNEY_CUT_OFF_NODE_ID,
  JOURNEY_ENTRY_NODE_ID,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_OTHER_NODE_ID,
  MAX_JOURNEY_STEPS,
} from '../../../common/journeys';
import {
  describeJourneyNode,
  isBoundaryMove,
  journeyChartLinksOf,
  nodeChangeOf,
  journeyColumnTitle,
  journeyMoves,
  journeyNeighbors,
  journeyNodeBadges,
  journeyStepLabels,
  toJourneyChart,
} from './to_journey_chart';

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

  it.each([
    [
      'a click by its data-otel-action name, with its element and page',
      { type: 'click', key: '#add-to-cart' },
      { tagName: 'button', name: 'add-to-cart', page: '/products/{slug}' },
      { kind: 'Clicked button on /products/{slug}', label: 'add-to-cart' },
    ],
    [
      'a click without a name by its selector',
      { type: 'click', key: 'nav > a' },
      { tagName: 'a' },
      { kind: 'Clicked link', label: 'nav > a' },
    ],
    [
      'an action by its name, with its page',
      { type: 'action', key: 'cart.add' },
      { page: '/cart' },
      { kind: 'Action on /cart', label: 'cart.add' },
    ],
    [
      'a page by its route',
      { type: 'page', key: '/cart' },
      {},
      { kind: 'Viewed page', label: '/cart' },
    ],
  ] as const)('names %s', (_, step, details, labels) => {
    expect(journeyStepLabels(step, details)).toEqual(labels);
  });

  it('badges the nodes whose sessions stand out, saying where they hit it', () => {
    const badges = journeyNodeBadges(
      {
        sessions: 100,
        baseline: { jsErrors: 0.02, failedRequests: 0.01, frustration: 0.05, poorLcp: 0.1 },
        nodes: [
          {
            offset: 2,
            id: 'exit',
            sessions: 30,
            lcpSessions: 0,
            jsErrors: 0.2,
            failedRequests: 0,
            frustration: 0.05,
            poorLcp: 0,
          },
        ],
        problemPaths: [],
        moves: [],
        steps: {},
      },
      (share) => `${Math.round(share * 100)}%`
    );
    const chart = toJourneyChart(
      {
        columns: [
          { offset: 2, sessions: 30, nodes: [{ id: 'exit', sessions: 30, boundary: 'exit' }] },
        ],
        links: [],
      },
      { direction: 'startsWith', hasAnchor: true },
      badges
    );

    expect(chart.columns[0].nodes[0].badges).toEqual([
      {
        id: 'jsErrors',
        iconType: 'bug',
        label: '20%',
        tooltip:
          '20% of these sessions hit a JS error on their last step, against 2% across the journey.',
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

  describe('the sessions the chart stops showing', () => {
    const columns = [
      {
        offset: 5,
        sessions: 9,
        nodes: [
          { id: JOURNEY_CONTINUES_NODE_ID, sessions: 7, limit: 'continues' as const },
          { id: JOURNEY_CUT_OFF_NODE_ID, sessions: 2, limit: 'cutOff' as const },
        ],
      },
    ];

    it('offers to show more steps of those that went on, and says the others were not read', () => {
      const chart = toJourneyChart(
        { columns, links: [] },
        { direction: 'startsWith', hasAnchor: true, steps: 5 }
      );

      expect(chart.columns[0].nodes).toEqual([
        {
          id: JOURNEY_CONTINUES_NODE_ID,
          kind: 'Went on past the last step',
          label: 'Show 3 more steps',
          value: 7,
          limit: 'continues',
          isStatic: false,
        },
        {
          id: JOURNEY_CUT_OFF_NODE_ID,
          kind: 'Cut off at 100 events, so the next steps were not read',
          label: 'Steps not read',
          value: 2,
          limit: 'cutOff',
          isStatic: true,
        },
      ]);
    });

    it('offers earlier steps for a journey that ends with the anchor, and none past the most', () => {
      const labelOf = (direction: 'startsWith' | 'endsWith', steps?: number) => {
        const [continues] = toJourneyChart(
          { columns, links: [] },
          { direction, hasAnchor: true, steps }
        ).columns[0].nodes;
        return [continues.kind, continues.label, continues.isStatic];
      };

      expect(labelOf('endsWith', 10)).toEqual([
        'Came from before the first step',
        'Show 5 earlier steps',
        false,
      ]);
      expect(labelOf('startsWith', MAX_JOURNEY_STEPS)).toEqual([
        'Went on past the last step',
        'Steps not shown',
        true,
      ]);
      expect(labelOf('startsWith')).toEqual([
        'Went on past the last step',
        'Steps not shown',
        true,
      ]);
    });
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

  it.each([
    [
      'a click the chart folds, by its name and where it happened',
      'click:#pay',
      { tagName: 'button', name: 'pay', page: '/checkout' },
      { kind: 'click', name: 'pay', kindLabel: 'Clicked button on /checkout' },
    ],
    ['a page', 'page:/cart', undefined, { kind: 'page', name: '/cart', kindLabel: 'Viewed page' }],
    [
      'the end of the sessions',
      JOURNEY_EXIT_NODE_ID,
      undefined,
      { kind: 'exit', name: 'Session ended', kindLabel: 'Exit' },
    ],
    [
      'the start of the sessions',
      JOURNEY_ENTRY_NODE_ID,
      undefined,
      { kind: 'entry', name: 'Session started', kindLabel: 'Entry' },
    ],
    [
      'the other steps',
      JOURNEY_OTHER_NODE_ID,
      undefined,
      { kind: 'other', name: 'Other steps', kindLabel: 'Other steps' },
    ],
    [
      'the sessions that went on',
      JOURNEY_CONTINUES_NODE_ID,
      undefined,
      { kind: 'continues', name: 'Steps not shown', kindLabel: 'Continues' },
    ],
    [
      'the sessions whose next steps were not read',
      JOURNEY_CUT_OFF_NODE_ID,
      undefined,
      { kind: 'cutOff', name: 'Steps not read', kindLabel: 'Cut off' },
    ],
  ] as const)('describes %s', (_, id, details, description) => {
    expect(describeJourneyNode(id, details)).toEqual(description);
  });
});

describe('journeyNeighbors', () => {
  const node = (id: string) => ({ id, sessions: 1 });
  const journey = {
    columns: [
      { offset: -1, sessions: 3, nodes: [node('page:/'), node('page:/search')] },
      { offset: 0, sessions: 3, nodes: [node('page:/cart')] },
      { offset: 1, sessions: 3, nodes: [node('page:/checkout'), node(JOURNEY_EXIT_NODE_ID)] },
    ],
    links: [
      { sourceColumn: 0, source: 'page:/', targetColumn: 1, target: 'page:/cart', sessions: 1 },
      {
        sourceColumn: 0,
        source: 'page:/search',
        targetColumn: 1,
        target: 'page:/cart',
        sessions: 2,
      },
      {
        sourceColumn: 1,
        source: 'page:/cart',
        targetColumn: 2,
        target: 'page:/checkout',
        sessions: 2,
      },
      {
        sourceColumn: 1,
        source: 'page:/cart',
        targetColumn: 2,
        target: JOURNEY_EXIT_NODE_ID,
        sessions: 1,
      },
    ],
  };

  it('gives the nodes the chart links a node to, before and after it, the most sessions first', () => {
    expect(journeyNeighbors(journey, { offset: 0, id: 'page:/cart' })).toEqual({
      before: [
        { node: { offset: -1, id: 'page:/search' }, sessions: 2 },
        { node: { offset: -1, id: 'page:/' }, sessions: 1 },
      ],
      after: [
        { node: { offset: 1, id: 'page:/checkout' }, sessions: 2 },
        { node: { offset: 1, id: JOURNEY_EXIT_NODE_ID }, sessions: 1 },
      ],
    });
  });

  it('gives none for a node the chart does not link', () => {
    expect(journeyNeighbors(journey, { offset: 1, id: JOURNEY_EXIT_NODE_ID })).toEqual({
      before: [{ node: { offset: 0, id: 'page:/cart' }, sessions: 1 }],
      after: [],
    });
  });
});

describe('journeyMoves', () => {
  const node = (id: string, sessions: number) => ({ id, sessions });
  const movesOf = (moves: ReturnType<typeof journeyMoves>) =>
    moves.map(({ source, target, sessions, stepSessions }) => [
      `${source.offset}:${source.id}`,
      `${target.offset}:${target.id}`,
      sessions,
      stepSessions,
    ]);

  it('lists the moves nearest the start first, each with the sessions of the step it went on from', () => {
    const moves = journeyMoves(
      {
        columns: [
          { offset: 0, sessions: 10, nodes: [node('page:/cart', 10)] },
          {
            offset: 1,
            sessions: 10,
            nodes: [node('page:/checkout', 6), node(JOURNEY_EXIT_NODE_ID, 4)],
          },
          {
            offset: 2,
            sessions: 6,
            nodes: [node('page:/done', 5), node(JOURNEY_EXIT_NODE_ID, 1)],
          },
        ],
        links: [
          {
            sourceColumn: 1,
            source: 'page:/checkout',
            targetColumn: 2,
            target: 'page:/done',
            sessions: 5,
          },
          {
            sourceColumn: 0,
            source: 'page:/cart',
            targetColumn: 1,
            target: JOURNEY_EXIT_NODE_ID,
            sessions: 4,
          },
          {
            sourceColumn: 0,
            source: 'page:/cart',
            targetColumn: 1,
            target: 'page:/checkout',
            sessions: 6,
          },
          {
            sourceColumn: 1,
            source: 'page:/checkout',
            targetColumn: 2,
            target: JOURNEY_EXIT_NODE_ID,
            sessions: 1,
          },
        ],
      },
      'startsWith'
    );

    expect(movesOf(moves)).toEqual([
      ['0:page:/cart', '1:page:/checkout', 6, 10],
      ['0:page:/cart', `1:${JOURNEY_EXIT_NODE_ID}`, 4, 10],
      ['1:page:/checkout', '2:page:/done', 5, 6],
      ['1:page:/checkout', `2:${JOURNEY_EXIT_NODE_ID}`, 1, 6],
    ]);
    expect(moves.map(isBoundaryMove)).toEqual([false, true, false, true]);
  });

  it('leaves out the links to the sessions the chart stops showing, which are no moves', () => {
    const moves = journeyMoves(
      {
        columns: [
          { offset: 0, sessions: 10, nodes: [node('page:/cart', 10)] },
          {
            offset: 1,
            sessions: 10,
            nodes: [
              node('page:/checkout', 6),
              node(JOURNEY_CUT_OFF_NODE_ID, 1),
              node(JOURNEY_EXIT_NODE_ID, 3),
            ],
          },
          { offset: 2, sessions: 6, nodes: [node(JOURNEY_CONTINUES_NODE_ID, 6)] },
        ],
        links: [
          {
            sourceColumn: 0,
            source: 'page:/cart',
            targetColumn: 1,
            target: 'page:/checkout',
            sessions: 6,
          },
          {
            sourceColumn: 0,
            source: 'page:/cart',
            targetColumn: 1,
            target: JOURNEY_CUT_OFF_NODE_ID,
            sessions: 1,
          },
          {
            sourceColumn: 0,
            source: 'page:/cart',
            targetColumn: 1,
            target: JOURNEY_EXIT_NODE_ID,
            sessions: 3,
          },
          {
            sourceColumn: 1,
            source: 'page:/checkout',
            targetColumn: 2,
            target: JOURNEY_CONTINUES_NODE_ID,
            sessions: 6,
          },
        ],
      },
      'startsWith'
    );

    expect(movesOf(moves)).toEqual([
      ['0:page:/cart', '1:page:/checkout', 6, 10],
      ['0:page:/cart', `1:${JOURNEY_EXIT_NODE_ID}`, 3, 10],
    ]);
  });

  it('gives a move of a journey that ends with a step the sessions of the step it got to', () => {
    const moves = journeyMoves(
      {
        columns: [
          {
            offset: -2,
            sessions: 5,
            nodes: [node(JOURNEY_ENTRY_NODE_ID, 3), node('page:/', 2)],
          },
          { offset: -1, sessions: 5, nodes: [node('page:/search', 5)] },
          { offset: 0, sessions: 8, nodes: [node('page:/cart', 8)] },
        ],
        links: [
          {
            sourceColumn: 0,
            source: JOURNEY_ENTRY_NODE_ID,
            targetColumn: 1,
            target: 'page:/search',
            sessions: 3,
          },
          {
            sourceColumn: 0,
            source: 'page:/',
            targetColumn: 1,
            target: 'page:/search',
            sessions: 2,
          },
          {
            sourceColumn: 1,
            source: 'page:/search',
            targetColumn: 2,
            target: 'page:/cart',
            sessions: 5,
          },
        ],
      },
      'endsWith'
    );

    expect(movesOf(moves)).toEqual([
      ['-1:page:/search', '0:page:/cart', 5, 8],
      [`-2:${JOURNEY_ENTRY_NODE_ID}`, '-1:page:/search', 3, 5],
      ['-2:page:/', '-1:page:/search', 2, 5],
    ]);
    expect(moves.map(isBoundaryMove)).toEqual([false, true, false]);
  });
});

describe('journeyMoves with signals', () => {
  const journey = {
    columns: [
      { offset: 0, sessions: 4, nodes: [{ id: 'page:/cart', sessions: 4 }] },
      {
        offset: 1,
        sessions: 4,
        nodes: [
          { id: 'page:/checkout', sessions: 3 },
          { id: JOURNEY_EXIT_NODE_ID, sessions: 1 },
        ],
      },
    ],
    links: [
      {
        sourceColumn: 0,
        source: 'page:/cart',
        targetColumn: 1,
        target: 'page:/checkout',
        sessions: 3,
      },
      {
        sourceColumn: 0,
        source: 'page:/cart',
        targetColumn: 1,
        target: JOURNEY_EXIT_NODE_ID,
        sessions: 1,
      },
    ],
  };

  it('gives each move its signals, none to one they do not have, and leaves them unset without', () => {
    const [checkout, exit] = journeyMoves(journey, 'startsWith', [
      {
        source: { offset: 0, id: 'page:/cart' },
        target: { offset: 1, id: 'page:/checkout' },
        medianMs: 4000,
        p75Ms: 9000,
        jsErrors: 0.25,
        frustration: null,
      },
    ]);

    expect(checkout).toMatchObject({
      medianMs: 4000,
      p75Ms: 9000,
      jsErrors: 0.25,
      frustration: null,
    });
    expect(exit).toMatchObject({ medianMs: null, p75Ms: null, jsErrors: null, frustration: null });
    expect(journeyMoves(journey, 'startsWith')[0]).not.toHaveProperty('medianMs');
  });
});

describe('journeyChartLinksOf', () => {
  it('gives the links of a path by their columns, a step the chart folds on the other steps', () => {
    const columns = [
      { offset: 0, sessions: 3, nodes: [{ id: 'page:/cart', sessions: 3 }] },
      {
        offset: 1,
        sessions: 3,
        nodes: [
          { id: 'page:/checkout', sessions: 2 },
          { id: JOURNEY_OTHER_NODE_ID, sessions: 1 },
        ],
      },
      { offset: 2, sessions: 1, nodes: [{ id: JOURNEY_EXIT_NODE_ID, sessions: 1 }] },
    ];

    expect(
      journeyChartLinksOf({ columns }, [
        { offset: 0, id: 'page:/cart' },
        { offset: 1, id: 'page:/help' },
        { offset: 2, id: JOURNEY_EXIT_NODE_ID },
      ])
    ).toEqual([
      {
        sourceColumn: 'column-0',
        source: 'page:/cart',
        targetColumn: 'column-1',
        target: JOURNEY_OTHER_NODE_ID,
      },
      {
        sourceColumn: 'column-1',
        source: JOURNEY_OTHER_NODE_ID,
        targetColumn: 'column-2',
        target: JOURNEY_EXIT_NODE_ID,
      },
    ]);
  });
});

describe('comparing a journey with an earlier one', () => {
  const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;
  const journey = {
    columns: [
      { offset: 0, sessions: 100, nodes: [{ id: 'page:/cart', sessions: 100 }] },
      {
        offset: 1,
        sessions: 100,
        nodes: [
          { id: 'page:/checkout', sessions: 60 },
          { id: JOURNEY_EXIT_NODE_ID, sessions: 40, boundary: 'exit' as const },
        ],
      },
    ],
    links: [
      {
        sourceColumn: 0,
        source: 'page:/cart',
        targetColumn: 1,
        target: 'page:/checkout',
        sessions: 60,
      },
      {
        sourceColumn: 0,
        source: 'page:/cart',
        targetColumn: 1,
        target: JOURNEY_EXIT_NODE_ID,
        sessions: 40,
      },
    ],
    sessions: 100,
    matchingSessions: 100,
    cappedSessions: 0,
    comparison: {
      comparison: 'previousWeek' as const,
      start: '2026-12-10T18:00:00.000Z',
      end: '2026-12-10T21:00:00.000Z',
      sessions: 80,
      matchingSessions: 80,
      columns: [
        { offset: 0, sessions: 80, nodes: [{ id: 'page:/cart', sessions: 80 }] },
        {
          offset: 1,
          sessions: 80,
          nodes: [
            { id: 'page:/checkout', sessions: 60 },
            { id: JOURNEY_EXIT_NODE_ID, sessions: 20 },
          ],
        },
      ],
      links: [
        { sourceColumn: 0, source: 'page:/cart', target: 'page:/checkout', sessions: 60 },
        { sourceColumn: 0, source: 'page:/cart', target: JOURNEY_EXIT_NODE_ID, sessions: 20 },
      ],
    },
  };

  it('says how much the share of each card changed, more sessions ending for the worse', () => {
    const { columns } = toJourneyChart(
      journey,
      { direction: 'startsWith', hasAnchor: true },
      undefined,
      percent
    );
    const [checkout, exit] = columns[1].nodes;

    expect(checkout.change).toEqual({
      label: '▼ 15.0 pp',
      color: 'subdued',
      tooltip: '60% of the column, against 75% (60 sessions) the week before',
    });
    expect(exit.change).toMatchObject({ label: '▲ 15.0 pp', color: 'danger' });
    // The anchor's column is every session, then as now.
    expect(columns[0].nodes[0].change).toBeUndefined();
  });

  it('says nothing of a change too small, or of a column of too few sessions then or now', () => {
    const before = { columnSessions: 100, comparison: 'previousDay' as const };
    expect(
      nodeChangeOf({ id: 'page:/a', sessions: 30 }, 100, { ...before, sessions: 30.4 }, percent)
    ).toBeUndefined();
    expect(
      nodeChangeOf(
        { id: 'page:/a', sessions: 30 },
        100,
        { ...before, sessions: 0, columnSessions: 9 },
        percent
      )
    ).toBeUndefined();
    expect(
      nodeChangeOf({ id: 'page:/a', sessions: 9 }, 9, { ...before, sessions: 30 }, percent)
    ).toBeUndefined();
  });

  it('gives each transition its share before and the change in points', () => {
    expect(
      journeyMoves(journey, 'startsWith').map(({ target, before, shareChange }) => [
        target.id,
        before,
        Math.round((shareChange ?? NaN) * 10) / 10,
      ])
    ).toEqual([
      ['page:/checkout', { sessions: 60, share: 0.75 }, -15],
      [JOURNEY_EXIT_NODE_ID, { sessions: 20, share: 0.25 }, 15],
    ]);
  });
});
