/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { LOCAL_INDICES } from '../../../common/indices';
import { JOURNEY_EXIT_NODE_ID } from '../../../common/journeys';
import { EVENT_EXCEPTION, EVENT_RAGE_CLICK } from '../../../common/otel_data';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import { modelJourney, type BuildJourneyOptions } from './build_journey';
import {
  getJourney,
  getJourneySteps,
  JOURNEY_SPAN_NAME,
  JOURNEY_STEP_DETAILS_SPAN_NAME,
  JOURNEY_STEPS_SPAN_NAME,
  journeyMoveSignals,
  SESSIONS_PROBE_SPAN_SUFFIX,
} from './get_journey';
import { encodeStepEvent, type JourneySessionRow } from './journey_queries';
import type { StepEvidenceRow } from './step_evidence';

jest.mock('../../lib/esql', () => ({
  ...jest.requireActual('../../lib/esql'),
  runEsql: jest.fn(),
}));

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const minute = (count: number) => T0 + count * 60_000;
const iso = (time: number) => new Date(time).toISOString();
const CART = 'page:/cart';
const CHECKOUT = 'page:/checkout';

const OPTIONS: BuildJourneyOptions = {
  direction: 'startsWith',
  anchor: { type: 'page', key: '/cart' },
  steps: 3,
  combineRepeated: false,
};

/** A session's row, its page steps a minute apart from `T0`. */
const row = (session: string, steps: string[]): JourneySessionRow => ({
  session,
  step_events: steps.map((step, index) =>
    encodeStepEvent({ id: step, at: minute(index), page: step, isLoad: false })
  ),
  events: steps.length,
  matching_sessions: 0,
});

const evidence = (session: string, event: string): StepEvidenceRow => ({
  session,
  '@timestamp': iso(minute(0.5)),
  step: CART,
  event,
  error_type: 'Error',
  error_message: 'x',
  selector: '#pay',
  vital: null,
  vital_value: null,
});

describe('journeyMoveSignals', () => {
  const wentOn = Array.from({ length: 12 }, (_, index) => `on-${index}`);
  const left = ['left-0', 'left-1', 'left-2'];
  const model = modelJourney(
    [...wentOn.map((id) => row(id, [CART, CHECKOUT])), ...left.map((id) => row(id, [CART]))],
    OPTIONS
  );
  const moves = journeyMoveSignals(model, new Set([...wentOn, ...left]), [
    ...wentOn.slice(0, 9).map((id) => evidence(id, EVENT_EXCEPTION)),
    evidence('on-0', EVENT_RAGE_CLICK),
  ]);
  const moveTo = (offset: number, target: string) =>
    moves.find((move) => move.target.offset === offset && move.target.id === target);

  it('times each move and gives the shares of its sessions that hit trouble on the step they left', () => {
    expect(moveTo(1, CHECKOUT)).toEqual({
      source: { offset: 0, id: CART },
      target: { offset: 1, id: CHECKOUT },
      medianMs: 60_000,
      p75Ms: 60_000,
      jsErrors: 9 / 12,
      frustration: 1 / 12,
    });
  });

  it('gives a move to an exit its shares but no time', () => {
    expect(moveTo(2, JOURNEY_EXIT_NODE_ID)).toEqual({
      source: { offset: 1, id: CHECKOUT },
      target: { offset: 2, id: JOURNEY_EXIT_NODE_ID },
      medianMs: null,
      p75Ms: null,
      jsErrors: 0,
      frustration: 0,
    });
  });

  it('says nothing of a move with too few sessions', () => {
    expect(moveTo(1, JOURNEY_EXIT_NODE_ID)).toMatchObject({
      medianMs: null,
      p75Ms: null,
      jsErrors: null,
      frustration: null,
    });
  });
});

describe('reading a slice of the sessions', () => {
  const search = {
    serviceName: 'shop',
    start: T0,
    end: minute(60),
    indices: LOCAL_INDICES,
    esClient: { search: jest.fn().mockResolvedValue({}) },
  } as unknown as ApplicationSearch;
  const queries = new Map<string, string>();

  /** Answers each read by its span: the probe's count of sessions, then the read's rows. */
  const respond = (probed: number, rows: Record<string, unknown[]>) =>
    jest
      .mocked(runEsql)
      .mockImplementation(async (_client, operationName, query: ComposerQuery) => {
        queries.set(operationName, query.toRequest().query);
        return (
          operationName.endsWith(SESSIONS_PROBE_SPAN_SUFFIX)
            ? [{ sessions: probed }]
            : (rows[operationName] ?? [])
        ) as never;
      });

  const journeyRows = [
    { ...row('s1', [CART, CHECKOUT, 'action:pay']), matching_sessions: 2 },
    { ...row('s2', [CART]), matching_sessions: 2 },
  ];

  beforeEach(() => {
    queries.clear();
    jest.mocked(runEsql).mockReset();
  });

  it('reads 1 / 16 of the sessions when the probe finds about 317,000, and says how many there are about', async () => {
    respond(1240, { [JOURNEY_SPAN_NAME]: journeyRows });

    const journey = await getJourney({ ...search, ...OPTIONS });

    expect(queries.get(`${JOURNEY_SPAN_NAME}${SESSIONS_PROBE_SPAN_SUFFIX}`)).toContain(
      'attributes.session.id < "010"'
    );
    expect(queries.get(JOURNEY_SPAN_NAME)).toContain('attributes.session.id < "100"');
    // Where its action steps happened is read from the same slice.
    expect(queries.get(JOURNEY_STEP_DETAILS_SPAN_NAME)).toContain('attributes.session.id < "100"');
    expect(journey).toMatchObject({ sessions: 2, matchingSessions: 32, sessionShare: 1 / 16 });
  });

  it('reads every session, and counts them, when there are few', async () => {
    respond(10, { [JOURNEY_SPAN_NAME]: journeyRows });

    const journey = await getJourney({ ...search, ...OPTIONS });

    expect(queries.get(JOURNEY_SPAN_NAME)).not.toContain('attributes.session.id <');
    expect(queries.get(JOURNEY_STEP_DETAILS_SPAN_NAME)).not.toContain('attributes.session.id <');
    expect(journey).toMatchObject({ sessions: 2, matchingSessions: 2 });
    expect(journey).not.toHaveProperty('sessionShare');
  });

  it("estimates the step picker's sessions from a slice of them too", async () => {
    respond(1240, { [JOURNEY_STEPS_SPAN_NAME]: [{ step: CART, sessions: 100 }] });

    const steps = await getJourneySteps(search);

    expect(queries.get(JOURNEY_STEPS_SPAN_NAME)).toContain('attributes.session.id < "100"');
    expect(steps.steps).toEqual([{ step: { type: 'page', key: '/cart' }, sessions: 1600 }]);
    expect(steps.sessionShare).toBe(1 / 16);
  });
});
