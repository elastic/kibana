/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  JOURNEY_COLUMN_NODES,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_OTHER_NODE_ID,
} from '../../../common/journeys';
import { buildJourney, type BuildJourneyOptions } from './build_journey';
import type { JourneySessionRow } from './journey_queries';

const page = (key: string) => `page:${key}`;

const session = (
  steps: string[] | string | null,
  { events = Array.isArray(steps) ? steps.length : 1, matching = 0 } = {}
): JourneySessionRow => ({ steps, events, matching_sessions: matching });

const STARTS_WITH_CART: BuildJourneyOptions = {
  direction: 'startsWith',
  anchor: { type: 'page', key: '/cart' },
  steps: 3,
  combineRepeated: false,
};

describe('buildJourney', () => {
  it('lays each path from the anchor in the first column of a journey that starts with it', () => {
    const journey = buildJourney(
      [
        session([page('/cart'), page('/checkout'), page('/done')], { matching: 3 }),
        session([page('/cart'), page('/checkout')], { matching: 3 }),
        session([page('/cart'), page('/home'), page('/cart')], { matching: 3 }),
      ],
      STARTS_WITH_CART
    );

    expect(journey.columns).toEqual([
      {
        offset: 0,
        sessions: 3,
        nodes: [{ id: page('/cart'), step: { type: 'page', key: '/cart' }, sessions: 3 }],
      },
      {
        offset: 1,
        sessions: 3,
        nodes: [
          { id: page('/checkout'), step: { type: 'page', key: '/checkout' }, sessions: 2 },
          { id: page('/home'), step: { type: 'page', key: '/home' }, sessions: 1 },
        ],
      },
      {
        offset: 2,
        sessions: 2,
        nodes: [
          { id: page('/cart'), step: { type: 'page', key: '/cart' }, sessions: 1 },
          { id: page('/done'), step: { type: 'page', key: '/done' }, sessions: 1 },
        ],
      },
    ]);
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
          sourceColumn: 0,
          source: page('/cart'),
          targetColumn: 1,
          target: page('/home'),
          sessions: 1,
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
          source: page('/home'),
          targetColumn: 2,
          target: page('/cart'),
          sessions: 1,
        },
      ])
    );
    expect(journey.links).toHaveLength(4);
    expect(journey).toMatchObject({ sessions: 3, matchingSessions: 3, cappedSessions: 0 });
  });

  it('reads the paths of a journey that ends with the anchor back from it, the anchor last', () => {
    const journey = buildJourney(
      [
        // Steps back from the anchor, as the query reads them for a journey that ends with it.
        session([page('/cart'), page('/product'), page('/home')]),
        session([page('/cart'), page('/home')]),
      ],
      { ...STARTS_WITH_CART, direction: 'endsWith' }
    );

    expect(journey.columns.map(({ offset, nodes }) => [offset, nodes.map(({ id }) => id)])).toEqual(
      [
        [-2, [page('/home')]],
        [-1, [page('/home'), page('/product')]],
        [0, [page('/cart')]],
      ]
    );
    expect(journey.links).toEqual(
      expect.arrayContaining([
        {
          sourceColumn: 0,
          source: page('/home'),
          targetColumn: 1,
          target: page('/product'),
          sessions: 1,
        },
        {
          sourceColumn: 1,
          source: page('/product'),
          targetColumn: 2,
          target: page('/cart'),
          sessions: 1,
        },
        {
          sourceColumn: 1,
          source: page('/home'),
          targetColumn: 2,
          target: page('/cart'),
          sessions: 1,
        },
      ])
    );
    expect(journey.links).toHaveLength(3);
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
    ]);

    const combined = buildJourney([session(steps)], { ...STARTS_WITH_CART, combineRepeated: true });
    expect(combined.columns.map(({ nodes }) => nodes[0].id)).toEqual([
      page('/cart'),
      page('/checkout'),
      page('/done'),
    ]);
  });

  it('starts from the anchor even when an event of the same time comes before it', () => {
    const journey = buildJourney([session([page('/home'), page('/cart'), page('/done')])], {
      ...STARTS_WITH_CART,
      steps: 2,
    });

    expect(journey.columns.map(({ nodes }) => nodes[0].id)).toEqual([page('/cart'), page('/done')]);
  });

  it('leaves out a session whose steps never reach the anchor, and one without steps', () => {
    const journey = buildJourney(
      [session([page('/home')], { matching: 4 }), session(null, { matching: 4 })],
      STARTS_WITH_CART
    );

    expect(journey).toEqual({
      columns: [],
      links: [],
      sessions: 0,
      matchingSessions: 4,
      cappedSessions: 0,
    });
  });

  it('starts from each entry page without an anchor, a single step read as one', () => {
    const journey = buildJourney(
      [session(page('/home')), session([page('/blog'), page('/home')])],
      {
        ...STARTS_WITH_CART,
        anchor: undefined,
      }
    );

    expect(journey.columns[0].nodes.map(({ id, sessions }) => [id, sessions])).toEqual([
      [page('/blog'), 1],
      [page('/home'), 1],
    ]);
    expect(journey.columns[1].nodes.map(({ id }) => id)).toEqual([page('/home')]);
  });

  it('shows the steps of the most sessions in a column and one node for the others', () => {
    const entries = Array.from({ length: JOURNEY_COLUMN_NODES + 2 }, (_, index) => `/p${index}`);
    // `/p0` is the entry of the most sessions, then `/p1`, and so on.
    const rows = entries.flatMap((key, index) =>
      Array.from({ length: entries.length - index }, () => session([page(key), page('/next')]))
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

  it('counts the sessions whose combined path may lack steps past the event cap', () => {
    const repeats = Array.from({ length: JOURNEY_MAX_SESSION_EVENTS }, () => page('/cart'));
    const journey = buildJourney(
      [
        session(repeats, { events: JOURNEY_MAX_SESSION_EVENTS + 1 }),
        session([page('/cart'), page('/a'), page('/b')], {
          events: JOURNEY_MAX_SESSION_EVENTS + 1,
        }),
      ],
      { ...STARTS_WITH_CART, combineRepeated: true }
    );

    expect(journey.cappedSessions).toBe(1);
  });
});
