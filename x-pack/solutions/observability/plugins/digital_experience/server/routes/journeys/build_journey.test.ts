/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  JOURNEY_COLUMN_NODES,
  JOURNEY_CONTINUES_NODE_ID,
  JOURNEY_CUT_OFF_NODE_ID,
  JOURNEY_ENTRY_NODE_ID,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_OTHER_NODE_ID,
} from '../../../common/journeys';
import {
  buildJourney,
  compareJourney,
  linkMovesOf,
  modelJourney,
  nodeVisits,
  pathGroups,
  percentileOf,
  type BuildJourneyOptions,
} from './build_journey';
import { encodeStepEvent, type JourneySessionRow, type StepEvent } from './journey_queries';

const page = (key: string) => `page:${key}`;
const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const minute = (count: number) => T0 + count * 60_000;

let nextSession = 0;

/**
 * A row as the query returns it: the steps in the journey's direction, a minute apart (forward in
 * time, or back in time for `backward`), every event read unless `events` says otherwise. A step
 * is on the page of `pages`, by default its own for a page step and none for another; its page steps
 * are route changes, or page loads with `loads` unless `loadsAt` says.
 */
const session = (
  steps: string[],
  {
    events = steps.length,
    matching = 0,
    backward = false,
    loads = false,
    loadsAt,
    pages,
    id = `s${nextSession++}`,
  }: {
    events?: number;
    matching?: number;
    backward?: boolean;
    loads?: boolean;
    loadsAt?: boolean[];
    pages?: Array<string | undefined>;
    id?: string;
  } = {}
): JourneySessionRow => {
  const packed = steps.map((step, index) =>
    encodeStepEvent({
      id: step,
      at: minute(backward ? -index : index),
      page: pages ? pages[index] : step.startsWith('page:') ? step : undefined,
      isLoad: loadsAt ? loadsAt[index] : loads && step.startsWith('page:'),
    })
  );
  return {
    session: id,
    step_events: packed.length === 1 ? packed[0] : packed,
    events,
    matching_sessions: matching,
  };
};

const STARTS_WITH_CART: BuildJourneyOptions = {
  direction: 'startsWith',
  anchor: { type: 'page', key: '/cart' },
  steps: 3,
  combineRepeated: false,
};

const ids = (journey: ReturnType<typeof buildJourney>) =>
  journey.columns.map(({ offset, nodes }) => [
    offset,
    nodes.map(({ id, sessions }) => `${id}=${sessions}`),
  ]);

describe('buildJourney', () => {
  it('lays each path from the anchor, and the sessions that ended in the column after their last step', () => {
    const journey = buildJourney(
      [
        session([page('/cart'), page('/checkout'), page('/done')], { matching: 3 }),
        session([page('/cart'), page('/checkout')], { matching: 3 }),
        session([page('/cart'), page('/home'), page('/cart')], { matching: 3 }),
      ],
      STARTS_WITH_CART
    );

    expect(ids(journey)).toEqual([
      [0, [`${page('/cart')}=3`]],
      [1, [`${page('/checkout')}=2`, `${page('/home')}=1`]],
      [2, [`${page('/cart')}=1`, `${page('/done')}=1`, `${JOURNEY_EXIT_NODE_ID}=1`]],
      // Past the last step: the sessions that ended right after it.
      [3, [`${JOURNEY_EXIT_NODE_ID}=2`]],
    ]);
    expect(journey.columns[2].nodes[2]).toEqual({
      id: JOURNEY_EXIT_NODE_ID,
      sessions: 1,
      boundary: 'exit',
    });
    expect(journey.links).toEqual(
      expect.arrayContaining([
        {
          sourceColumn: 0,
          source: page('/cart'),
          targetColumn: 1,
          target: page('/checkout'),
          sessions: 2,
        },
        {
          sourceColumn: 1,
          source: page('/checkout'),
          targetColumn: 2,
          target: page('/done'),
          sessions: 1,
        },
        {
          sourceColumn: 1,
          source: page('/checkout'),
          targetColumn: 2,
          target: JOURNEY_EXIT_NODE_ID,
          sessions: 1,
        },
      ])
    );
    expect(journey.links).toHaveLength(7);
    expect(journey).toMatchObject({ sessions: 3, matchingSessions: 3, cappedSessions: 0 });
  });

  it('reads a journey that ends with the anchor back from it, and the sessions that started before', () => {
    const journey = buildJourney(
      [
        session([page('/cart'), page('/product'), page('/home')], { backward: true }),
        session([page('/cart'), page('/home')], { backward: true }),
      ],
      { ...STARTS_WITH_CART, direction: 'endsWith' }
    );

    expect(ids(journey)).toEqual([
      [-3, [`${JOURNEY_ENTRY_NODE_ID}=1`]],
      [-2, [`${page('/home')}=1`, `${JOURNEY_ENTRY_NODE_ID}=1`]],
      [-1, [`${page('/home')}=1`, `${page('/product')}=1`]],
      [0, [`${page('/cart')}=2`]],
    ]);
    expect(journey.links).toEqual(
      expect.arrayContaining([
        // The session that started right before the first step.
        {
          sourceColumn: 0,
          source: JOURNEY_ENTRY_NODE_ID,
          targetColumn: 1,
          target: page('/home'),
          sessions: 1,
        },
        {
          sourceColumn: 1,
          source: JOURNEY_ENTRY_NODE_ID,
          targetColumn: 2,
          target: page('/home'),
          sessions: 1,
        },
        {
          sourceColumn: 2,
          source: page('/home'),
          targetColumn: 3,
          target: page('/cart'),
          sessions: 1,
        },
      ])
    );
  });

  it('says when a session goes on past the journey, or its events were not all read, rather than that it ended', () => {
    const capped = { events: JOURNEY_MAX_SESSION_EVENTS + 1 };
    const journey = buildJourney(
      [
        session([page('/cart'), page('/a'), page('/b'), page('/c')]),
        // Its events were not all read: its steps stop before the journey's do, or right at its end.
        session([page('/cart'), page('/a')], capped),
        session([page('/cart'), page('/a'), page('/b')], capped),
        // A step past the journey's last one was read, so it goes on whatever was not read.
        session([page('/cart'), page('/a'), page('/b'), page('/c')], capped),
      ],
      STARTS_WITH_CART
    );

    expect(ids(journey)).toEqual([
      [0, [`${page('/cart')}=4`]],
      [1, [`${page('/a')}=4`]],
      [2, [`${page('/b')}=3`, `${JOURNEY_CUT_OFF_NODE_ID}=1`]],
      [3, [`${JOURNEY_CONTINUES_NODE_ID}=2`, `${JOURNEY_CUT_OFF_NODE_ID}=1`]],
    ]);
    expect(journey.columns[3].nodes[0]).toEqual({
      id: JOURNEY_CONTINUES_NODE_ID,
      sessions: 2,
      limit: 'continues',
    });
    expect(journey.links).toEqual(
      expect.arrayContaining([
        {
          sourceColumn: 1,
          source: page('/a'),
          targetColumn: 2,
          target: JOURNEY_CUT_OFF_NODE_ID,
          sessions: 1,
        },
        {
          sourceColumn: 2,
          source: page('/b'),
          targetColumn: 3,
          target: JOURNEY_CONTINUES_NODE_ID,
          sessions: 2,
        },
        {
          sourceColumn: 2,
          source: page('/b'),
          targetColumn: 3,
          target: JOURNEY_CUT_OFF_NODE_ID,
          sessions: 1,
        },
      ])
    );
    expect(journey.columns.flatMap(({ nodes }) => nodes.map(({ id }) => id))).not.toContain(
      JOURNEY_EXIT_NODE_ID
    );
    expect(journey.cappedSessions).toBe(1);
  });

  it('shows the sessions that came from before the first step of a journey that ends with the anchor', () => {
    const journey = buildJourney(
      [
        session([page('/cart'), page('/a'), page('/b'), page('/c')], { backward: true }),
        session([page('/cart'), page('/a'), page('/b')], { backward: true }),
      ],
      { ...STARTS_WITH_CART, direction: 'endsWith' }
    );

    expect(ids(journey)[0]).toEqual([
      -3,
      [`${JOURNEY_ENTRY_NODE_ID}=1`, `${JOURNEY_CONTINUES_NODE_ID}=1`],
    ]);
    expect(journey.links).toContainEqual({
      sourceColumn: 0,
      source: JOURNEY_CONTINUES_NODE_ID,
      targetColumn: 1,
      target: page('/b'),
      sessions: 1,
    });
  });

  it('narrows to the sessions that went on past the journey, and keeps them on their own node', () => {
    const rows = [
      session([page('/cart'), page('/a'), page('/b'), page('/c')]),
      session([page('/cart'), page('/a'), page('/b')]),
    ];

    const wentOn = buildJourney(rows, {
      ...STARTS_WITH_CART,
      through: [{ offset: 3, id: JOURNEY_CONTINUES_NODE_ID }],
    });

    expect(wentOn.sessions).toBe(1);
    expect(ids(wentOn)[3]).toEqual([3, [`${JOURNEY_CONTINUES_NODE_ID}=1`]]);
    expect(
      wentOn.nodeLinks?.find(({ column, id }) => column === 3 && id === JOURNEY_CONTINUES_NODE_ID)
        ?.links
    ).toHaveLength(3);
  });

  it('combines a step that repeats the one before it when asked to', () => {
    const steps = [
      page('/cart'),
      page('/cart'),
      page('/checkout'),
      page('/checkout'),
      page('/done'),
    ];

    const separate = buildJourney([session(steps)], STARTS_WITH_CART);
    expect(separate.columns.map(({ nodes }) => nodes[0].id)).toEqual([
      page('/cart'),
      page('/cart'),
      page('/checkout'),
      JOURNEY_CONTINUES_NODE_ID,
    ]);

    const combined = buildJourney([session(steps)], { ...STARTS_WITH_CART, combineRepeated: true });
    expect(combined.columns.map(({ nodes }) => nodes[0].id)).toEqual([
      page('/cart'),
      page('/checkout'),
      page('/done'),
      JOURNEY_EXIT_NODE_ID,
    ]);
  });

  it('starts from the anchor even when an event of the same time comes before it', () => {
    const journey = buildJourney([session([page('/home'), page('/cart'), page('/done')])], {
      ...STARTS_WITH_CART,
      steps: 2,
    });

    expect(journey.columns.map(({ nodes }) => nodes[0].id)).toEqual([
      page('/cart'),
      page('/done'),
      JOURNEY_EXIT_NODE_ID,
    ]);
  });

  describe('events of the same millisecond', () => {
    const rowOf = (id: string, events: StepEvent[]): JourneySessionRow => ({
      session: id,
      step_events: events.map(encodeStepEvent),
      events: events.length,
      matching_sessions: 0,
    });
    const cart: StepEvent = { id: page('/cart'), at: minute(0), page: page('/cart'), isLoad: true };
    // A click on `/cart` and the route change to `/checkout` it led to, logged the same millisecond.
    const click: StepEvent = {
      id: 'click:#checkout',
      at: minute(1),
      page: page('/cart'),
      isLoad: false,
    };
    const checkout: StepEvent = {
      id: page('/checkout'),
      at: minute(1),
      page: page('/checkout'),
      isLoad: false,
    };
    const stepsOf = (journey: ReturnType<typeof buildJourney>) =>
      journey.columns.map(({ nodes }) => nodes[0].id);

    it('puts a click before the route change it led to, in whatever order they come', () => {
      const options = { ...STARTS_WITH_CART, steps: 3, includeClicks: true };

      expect(stepsOf(buildJourney([rowOf('a', [cart, checkout, click])], options))).toEqual([
        page('/cart'),
        'click:#checkout',
        page('/checkout'),
        JOURNEY_EXIT_NODE_ID,
      ]);
      expect(stepsOf(buildJourney([rowOf('b', [cart, click, checkout])], options))).toEqual(
        stepsOf(buildJourney([rowOf('a', [cart, checkout, click])], options))
      );
    });

    it('puts an event on a page after the page step it happened on', () => {
      const started: StepEvent = {
        id: 'action:begin_checkout',
        at: minute(1),
        page: page('/checkout'),
        isLoad: false,
      };

      expect(
        stepsOf(buildJourney([rowOf('a', [cart, started, checkout])], STARTS_WITH_CART))
      ).toEqual([page('/cart'), page('/checkout'), 'action:begin_checkout', JOURNEY_EXIT_NODE_ID]);
    });

    it('reads them back in the same order for a journey that ends with the anchor', () => {
      // Read back from `/checkout`, newest first, with the click before the route change.
      const journey = buildJourney([rowOf('a', [click, checkout, cart])], {
        ...STARTS_WITH_CART,
        direction: 'endsWith',
        anchor: { type: 'page', key: '/checkout' },
        steps: 3,
        includeClicks: true,
      });

      expect(stepsOf(journey)).toEqual([
        JOURNEY_ENTRY_NODE_ID,
        page('/cart'),
        'click:#checkout',
        page('/checkout'),
      ]);
    });
  });

  it('leaves out a session whose steps never reach the anchor, and one without steps', () => {
    const journey = buildJourney(
      [
        session([page('/home')], { matching: 4 }),
        { ...session([], { matching: 4 }), step_events: null },
      ],
      STARTS_WITH_CART
    );

    expect(journey).toEqual({
      columns: [],
      links: [],
      sessions: 0,
      matchingSessions: 4,
      cappedSessions: 0,
      nodeLinks: [],
    });
  });

  it('shows the steps of the most sessions in a column and one node for the others', () => {
    const entries = Array.from({ length: JOURNEY_COLUMN_NODES + 2 }, (_, index) => `/p${index}`);
    // `/p0` is the entry of the most sessions, then `/p1`, and so on.
    const rows = entries.flatMap((key, index) =>
      Array.from({ length: entries.length - index }, () =>
        session([page(key), page('/next'), page('/more')])
      )
    );

    const journey = buildJourney(rows, { ...STARTS_WITH_CART, anchor: undefined });
    const [entry] = journey.columns;

    expect(entry.nodes).toHaveLength(JOURNEY_COLUMN_NODES);
    expect(entry.nodes.slice(0, -1).map(({ id }) => id)).toEqual(
      entries.slice(0, JOURNEY_COLUMN_NODES - 1).map(page)
    );
    expect(entry.nodes[JOURNEY_COLUMN_NODES - 1]).toEqual({
      id: JOURNEY_OTHER_NODE_ID,
      sessions: 6,
      otherSteps: 3,
    });
    expect(entry.sessions).toBe(rows.length);
    expect(journey.links).toContainEqual({
      sourceColumn: 0,
      source: JOURNEY_OTHER_NODE_ID,
      targetColumn: 1,
      target: page('/next'),
      sessions: 6,
    });
  });

  it('narrows to the sessions through each node, an exit included', () => {
    const rows = [
      session([page('/cart'), page('/checkout'), page('/done')]),
      session([page('/cart'), page('/checkout')]),
      session([page('/cart'), page('/home')]),
    ];

    const throughCheckout = buildJourney(rows, {
      ...STARTS_WITH_CART,
      through: [{ offset: 1, id: page('/checkout') }],
    });
    expect(ids(throughCheckout)).toEqual([
      [0, [`${page('/cart')}=2`]],
      [1, [`${page('/checkout')}=2`]],
      [2, [`${page('/done')}=1`, `${JOURNEY_EXIT_NODE_ID}=1`]],
      [3, [`${JOURNEY_EXIT_NODE_ID}=1`]],
    ]);

    const leftAfterOneStep = buildJourney(rows, {
      ...STARTS_WITH_CART,
      through: [{ offset: 2, id: JOURNEY_EXIT_NODE_ID }],
    });
    expect(leftAfterOneStep.sessions).toBe(2);
    expect(ids(leftAfterOneStep)[1]).toEqual([1, [`${page('/checkout')}=1`, `${page('/home')}=1`]]);
  });

  it('narrows to the other steps of the chart they were picked from', () => {
    const times = (count: number, keys: string[]) =>
      Array.from({ length: count }, () => session(keys.map(page)));
    const rows = [
      // Through `/a`, five steps of three sessions each lead, then `/q1` and `/q2`, one each.
      ...['/p1', '/p2', '/p3', '/p4', '/p5'].flatMap((key) => times(3, ['/cart', '/a', key])),
      ...times(1, ['/cart', '/a', '/q1']),
      ...times(1, ['/cart', '/a', '/q2']),
      // Through `/b`, `/q1` and `/q2` lead the whole journey's column instead.
      ...times(10, ['/cart', '/b', '/q1']),
      ...times(10, ['/cart', '/b', '/q2']),
    ];

    const journey = buildJourney(rows, {
      ...STARTS_WITH_CART,
      through: [
        { offset: 1, id: page('/a') },
        { offset: 2, id: JOURNEY_OTHER_NODE_ID },
      ],
    });

    expect(journey.sessions).toBe(2);
    expect(ids(journey)[2]).toEqual([2, [`${page('/q1')}=1`, `${page('/q2')}=1`]]);
  });
});

describe('click and action steps', () => {
  it('keeps the page each step happened on, and names no page for an event without one', () => {
    const row = session([page('/cart'), 'click:#pay', 'action:pay'], {
      pages: [page('/cart'), page('/cart'), undefined],
    });
    const model = modelJourney([row], { ...STARTS_WITH_CART, steps: 4 });

    expect(model.paths[0].steps.map(({ id, page: on }) => [id, on])).toEqual([
      [page('/cart'), page('/cart')],
      ['click:#pay', page('/cart')],
      ['action:pay', undefined],
    ]);
  });
});

describe('page loads', () => {
  const loadingOf = (row: JourneySessionRow, options: BuildJourneyOptions) =>
    modelJourney([row], options).paths[0].steps.map(({ id, loadingSince }) => [id, loadingSince]);

  it('marks a page load as loading from the step before it, and from the start without one', () => {
    const row = session(
      [page('/cart'), 'click:#pay', page('/checkout'), page('/done'), page('/done')],
      // The first `/done` is a route change.
      { loadsAt: [true, false, true, false, true] }
    );

    expect(loadingOf(row, { ...STARTS_WITH_CART, steps: 5 })).toEqual([
      [page('/cart'), 0],
      ['click:#pay', undefined],
      [page('/checkout'), minute(1)],
      [page('/done'), undefined],
      // A reload: the step before it was on the same page.
      [page('/done'), undefined],
    ]);
  });

  it('reads back from the anchor, and leaves the first page load unmarked when it was capped', () => {
    const steps = [page('/cart'), page('/checkout'), page('/home')];
    const options: BuildJourneyOptions = {
      ...STARTS_WITH_CART,
      direction: 'endsWith',
      steps: 3,
    };

    expect(loadingOf(session(steps, { backward: true, loads: true }), options)).toEqual([
      [page('/home'), 0],
      [page('/checkout'), minute(-2)],
      [page('/cart'), minute(-1)],
    ]);
    expect(
      loadingOf(
        session(steps, { backward: true, loads: true, events: JOURNEY_MAX_SESSION_EVENTS + 1 }),
        options
      )[0]
    ).toEqual([page('/home'), undefined]);
  });
});

describe('compareJourney', () => {
  it("counts another time range's sessions on the journey's own nodes, a step it folds on the other steps", () => {
    const pages = Array.from({ length: JOURNEY_COLUMN_NODES }, (_, index) => page(`/p${index}`));
    // Every step but the last of `pages` has a node of its own; the last is on the other steps.
    const journey = modelJourney(
      [
        ...pages
          .slice(0, -1)
          .flatMap((next, index) =>
            Array.from({ length: 10 - index }, () => session([page('/cart'), next]))
          ),
        session([page('/cart'), pages[pages.length - 1]]),
        session([page('/cart'), page('/help')]),
        session([page('/cart')]),
      ],
      STARTS_WITH_CART
    );
    const other = modelJourney(
      [
        session([page('/cart'), page('/p0')]),
        session([page('/cart'), page('/new')]),
        session([page('/cart')]),
        session([page('/cart')]),
      ],
      STARTS_WITH_CART
    );

    const { columns, links } = compareJourney(journey, other);

    expect(columns.map(({ offset, sessions, nodes }) => [offset, sessions, nodes])).toEqual([
      [0, 4, [{ id: page('/cart'), sessions: 4 }]],
      [
        1,
        4,
        [
          { id: page('/p0'), sessions: 1 },
          { id: JOURNEY_OTHER_NODE_ID, sessions: 1 },
          { id: JOURNEY_EXIT_NODE_ID, sessions: 2 },
        ],
      ],
      // The sessions that went one step on and ended.
      [2, 2, [{ id: JOURNEY_EXIT_NODE_ID, sessions: 2 }]],
    ]);
    expect(links.map(({ source, target, sessions }) => [source, target, sessions])).toEqual([
      [page('/cart'), page('/p0'), 1],
      [page('/p0'), JOURNEY_EXIT_NODE_ID, 1],
      [page('/cart'), JOURNEY_OTHER_NODE_ID, 1],
      [JOURNEY_OTHER_NODE_ID, JOURNEY_EXIT_NODE_ID, 1],
      [page('/cart'), JOURNEY_EXIT_NODE_ID, 2],
    ]);
  });
});

describe('nodeLinks', () => {
  it("gives each node the links of its sessions' whole paths, before and after it", () => {
    const journey = buildJourney(
      [
        session([page('/cart'), page('/checkout'), page('/done')]),
        session([page('/cart'), page('/home'), page('/search')]),
      ],
      STARTS_WITH_CART
    );
    const linksOf = (column: number, id: string) =>
      journey.nodeLinks
        ?.find((node) => node.column === column && node.id === id)
        ?.links.map((index) => `${journey.links[index].source} > ${journey.links[index].target}`);

    expect(linksOf(1, page('/checkout'))).toEqual([
      `${page('/cart')} > ${page('/checkout')}`,
      `${page('/checkout')} > ${page('/done')}`,
      `${page('/done')} > ${JOURNEY_EXIT_NODE_ID}`,
    ]);
    // The anchor's node has every session's paths.
    expect(linksOf(0, page('/cart'))).toHaveLength(6);
  });
});

describe('linkMovesOf', () => {
  it("gives each link of the chart its sessions' moves, with the steps they left and got to", () => {
    const model = modelJourney(
      [
        session([page('/cart'), page('/checkout')], { id: 'went-on' }),
        session([page('/cart')], { id: 'left' }),
      ],
      STARTS_WITH_CART
    );

    expect(
      linkMovesOf(model).map(({ sourceColumn, source, target, moves }) => [
        sourceColumn,
        source,
        target,
        moves.map(({ session: id, from, to }) => [id, from?.id, to?.id]),
      ])
    ).toEqual([
      [0, page('/cart'), page('/checkout'), [['went-on', page('/cart'), page('/checkout')]]],
      [1, page('/checkout'), JOURNEY_EXIT_NODE_ID, [['went-on', page('/checkout'), undefined]]],
      [0, page('/cart'), JOURNEY_EXIT_NODE_ID, [['left', page('/cart'), undefined]]],
    ]);
    expect(
      buildJourney(
        [
          session([page('/cart'), page('/checkout')], { id: 'went-on' }),
          session([page('/cart')], { id: 'left' }),
        ],
        STARTS_WITH_CART
      ).links.map(({ sourceColumn, source, target, sessions }) => [
        sourceColumn,
        source,
        target,
        sessions,
      ])
    ).toEqual([
      [0, page('/cart'), page('/checkout'), 1],
      [1, page('/checkout'), JOURNEY_EXIT_NODE_ID, 1],
      [0, page('/cart'), JOURNEY_EXIT_NODE_ID, 1],
    ]);
  });
});

describe('links that sessions went back along', () => {
  it('counts the sessions of a link that went back to the step they were on before its source', () => {
    const journey = buildJourney(
      [
        session([page('/cart'), page('/home'), page('/cart')]),
        session([page('/cart'), page('/home'), page('/search')]),
      ],
      STARTS_WITH_CART
    );

    expect(
      journey.links.map(({ source, target, sessions, wentBack }) => [
        source,
        target,
        sessions,
        wentBack,
      ])
    ).toEqual([
      [page('/cart'), page('/home'), 2, undefined],
      [page('/home'), page('/cart'), 1, 1],
      [page('/cart'), JOURNEY_EXIT_NODE_ID, 1, undefined],
      [page('/home'), page('/search'), 1, undefined],
      [page('/search'), JOURNEY_EXIT_NODE_ID, 1, undefined],
    ]);
  });
});

describe('nodeVisits', () => {
  const rows = [
    session([page('/cart'), page('/checkout'), page('/done')], { id: 'went-on' }),
    session([page('/cart'), page('/checkout')], { id: 'left' }),
  ];
  const model = modelJourney(rows, STARTS_WITH_CART);

  it('gives the time each session of a step spent on it, until its next step', () => {
    expect(nodeVisits(model, { offset: 1, id: page('/checkout') })).toEqual({
      sessions: 2,
      visits: [
        {
          session: 'went-on',
          step: page('/checkout'),
          page: page('/checkout'),
          at: minute(1),
          until: minute(2),
        },
        {
          session: 'left',
          step: page('/checkout'),
          page: page('/checkout'),
          at: minute(1),
          until: undefined,
          ended: true,
        },
      ],
    });
  });

  it('gives the last step of the sessions that ended, and the same column of those that went on', () => {
    expect(nodeVisits(model, { offset: 2, id: JOURNEY_EXIT_NODE_ID })).toEqual({
      sessions: 1,
      visits: [
        {
          session: 'left',
          step: page('/checkout'),
          page: page('/checkout'),
          at: minute(1),
          until: undefined,
          ended: true,
        },
      ],
      continued: [
        {
          session: 'went-on',
          step: page('/checkout'),
          page: page('/checkout'),
          at: minute(1),
          until: minute(2),
        },
      ],
    });
  });

  it('compares the sessions that ended right past the last step with those that went on from it', () => {
    const past = modelJourney(
      [
        session([page('/cart'), page('/a'), page('/b'), page('/c')], { id: 'went-on' }),
        session([page('/cart'), page('/a'), page('/b')], { id: 'left' }),
      ],
      STARTS_WITH_CART
    );

    const { sessions, visits, continued } = nodeVisits(past, {
      offset: 3,
      id: JOURNEY_EXIT_NODE_ID,
    });

    expect(sessions).toBe(1);
    expect(visits.map(({ session: id, step }) => [id, step])).toEqual([['left', page('/b')]]);
    expect(continued?.map(({ session: id, step }) => [id, step])).toEqual([
      ['went-on', page('/b')],
    ]);
  });
});

describe('pathGroups and percentileOf', () => {
  const model = modelJourney(
    [
      session([page('/cart'), page('/checkout'), page('/done'), page('/home')]),
      session([page('/cart'), page('/checkout'), page('/done')]),
      session([page('/cart'), page('/checkout')]),
    ],
    { ...STARTS_WITH_CART, steps: 4 }
  );

  it('groups the sessions by their first nodes from the anchor, an exit within them included', () => {
    expect(
      pathGroups(model, 3).map(({ nodes, paths }) => [
        nodes.map(({ id }) => id).join(' > '),
        paths.length,
      ])
    ).toEqual([
      [[page('/cart'), page('/checkout'), page('/done')].join(' > '), 2],
      [[page('/cart'), page('/checkout'), JOURNEY_EXIT_NODE_ID].join(' > '), 1],
    ]);
  });

  it('keeps the steps the chart folds into one node, so every way is one someone can follow', () => {
    const pages = Array.from({ length: JOURNEY_COLUMN_NODES + 1 }, (_, index) =>
      page(`/p${index}`)
    );
    const folded = modelJourney(
      pages.map((next) => session([page('/cart'), next])),
      STARTS_WITH_CART
    );

    const groups = pathGroups(folded, 2).map(({ nodes }) => nodes.map(({ id }) => id));
    expect(groups).toHaveLength(pages.length);
    expect(groups.flat()).not.toContain(JOURNEY_OTHER_NODE_ID);
  });

  it('takes the nearest rank as a percentile', () => {
    expect(percentileOf([4, 1, 3, 2], 0.5)).toBe(2);
    expect(percentileOf([4, 1, 3, 2], 0.75)).toBe(3);
    expect(percentileOf([], 0.75)).toBeNull();
  });
});
