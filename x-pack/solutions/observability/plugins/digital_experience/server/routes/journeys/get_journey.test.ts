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
import type { SummariesReach } from '../../services/sessions/summaries_reach';
import type { ApplicationSearch } from '../application_tab_route';
import { modelJourney, type BuildJourneyOptions } from './build_journey';
import {
  getJourney,
  getJourneySteps,
  JOURNEY_SPAN_NAME,
  JOURNEY_STEP_DETAILS_SPAN_NAME,
  JOURNEY_STEPS_SPAN_NAME,
  journeyMoveSignals,
  PICK_SPAN_SUFFIX,
  ROUTELESS_SPAN_SUFFIX,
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

describe('picking the sessions a journey reads', () => {
  const HOUR = 60 * 60_000;
  const search = {
    serviceName: 'shop',
    start: T0,
    end: T0 + 24 * HOUR,
    indices: LOCAL_INDICES,
    esClient: { search: jest.fn() },
  } as unknown as ApplicationSearch;
  /** Summaries that hold the whole day. */
  const summaries: SummariesReach = {
    from: T0 - HOUR,
    until: T0 + 25 * HOUR,
    lagThresholdMs: 5 * 60_000,
    summarizedFrom: T0 - HOUR,
  };
  const queries = new Map<string, string>();
  const picked = { sessions: 317_473, ids: ['s1', 's2'] };

  /** Answers each query by its span: the pick, the look for routeless pages, the probe, the read. */
  const respond = ({
    routeless = false,
    probed = 0,
  }: { routeless?: boolean; probed?: number } = {}) =>
    jest
      .mocked(runEsql)
      .mockImplementation(async (_client, operationName, query: ComposerQuery) => {
        queries.set(operationName, query.toRequest().query);
        if (operationName.endsWith(PICK_SPAN_SUFFIX)) return [picked] as never;
        if (operationName.endsWith(ROUTELESS_SPAN_SUFFIX)) {
          return (routeless ? [{ '@timestamp': iso(T0) }] : []) as never;
        }
        if (operationName.endsWith(SESSIONS_PROBE_SPAN_SUFFIX))
          return [{ sessions: probed }] as never;
        if (operationName === JOURNEY_SPAN_NAME) return journeyRows as never;
        if (operationName === JOURNEY_STEPS_SPAN_NAME)
          return [{ step: CART, sessions: 100 }] as never;
        return [] as never;
      });
  const summariesSearch = jest.mocked(search.esClient.search);

  const journeyRows = [
    { ...row('s1', [CART, CHECKOUT, 'action:pay']), matching_sessions: 2 },
    { ...row('s2', [CART]), matching_sessions: 2 },
  ];

  beforeEach(() => {
    queries.clear();
    jest.mocked(runEsql).mockReset();
    summariesSearch.mockReset();
  });

  it('counts every session from the events, and reads only those of its sample', async () => {
    respond();

    const journey = await getJourney({ ...search, ...OPTIONS, summaries });

    expect(queries.get(`${JOURNEY_SPAN_NAME}${PICK_SPAN_SUFFIX}`)).toContain(
      'attributes.url.template == "/cart"'
    );
    expect(queries.get(JOURNEY_SPAN_NAME)).toContain('attributes.session.id IN ("s1", "s2")');
    // Where its action steps happened is read from the same sessions.
    expect(queries.get(JOURNEY_STEP_DETAILS_SPAN_NAME)).toContain(
      'attributes.session.id IN ("s1", "s2")'
    );
    expect(journey).toMatchObject({ sessions: 2, matchingSessions: 317_473 });
    expect(journey).not.toHaveProperty('sessionShare');
    expect(summariesSearch).not.toHaveBeenCalled();
  });

  it('looks for pages without routes only for a page anchor', async () => {
    respond();

    await getJourney({ ...search, ...OPTIONS, anchor: { type: 'action', key: 'pay' } });

    expect(queries.get(`${JOURNEY_SPAN_NAME}${PICK_SPAN_SUFFIX}`)).toContain(
      'event_name == "action.pay"'
    );
    expect(queries.has(`${JOURNEY_SPAN_NAME}${ROUTELESS_SPAN_SUFFIX}`)).toBe(false);
  });

  it("picks a page's sessions from the summaries when some pages have no route, and estimates how many reached it", async () => {
    respond({ routeless: true });
    summariesSearch.mockResolvedValue({
      hits: {
        total: { value: 40 },
        hits: ['s1', 's2', 's3', 's4'].map((id) => ({ fields: { 'session.id': [id] } })),
      },
    } as never);

    const journey = await getJourney({ ...search, ...OPTIONS, summaries });

    expect(JSON.stringify(summariesSearch.mock.calls[0][1])).toContain('"journey_routes":"/cart"');
    expect(queries.get(JOURNEY_SPAN_NAME)).toContain(
      'attributes.session.id IN ("s1", "s2", "s3", "s4")'
    );
    // 2 of the 4 candidates read reached the page in the range: about 20 of the 40.
    expect(journey).toMatchObject({ sessions: 2, matchingSessions: 20, sessionShare: 0.1 });
  });

  it('reads a slice of the sessions when some pages have no route and the summaries cannot pick', async () => {
    respond({ routeless: true, probed: 1240 });

    // None: no summaries, the summaries' search fails, and they hold none of the page.
    const withoutSummaries = await getJourney({ ...search, ...OPTIONS, summaries: null });
    summariesSearch.mockRejectedValueOnce(new Error('security_exception'));
    const refused = await getJourney({ ...search, ...OPTIONS, summaries });
    summariesSearch.mockResolvedValueOnce({ hits: { total: { value: 0 }, hits: [] } } as never);
    const none = await getJourney({ ...search, ...OPTIONS, summaries });

    expect(queries.get(JOURNEY_SPAN_NAME)).toContain('attributes.session.id < "100"');
    for (const journey of [withoutSummaries, refused, none]) {
      expect(journey).toMatchObject({ sessions: 2, matchingSessions: 32, sessionShare: 1 / 16 });
    }
  });

  it('reads the slice from the events when a range is too short for the summaries', async () => {
    respond({ routeless: true, probed: 10 });

    const journey = await getJourney({
      ...search,
      ...OPTIONS,
      end: T0 + HOUR,
      summaries,
    });

    expect(summariesSearch).not.toHaveBeenCalled();
    expect(queries.get(JOURNEY_SPAN_NAME)).not.toContain('attributes.session.id <');
    expect(journey).toMatchObject({ sessions: 2, matchingSessions: 2 });
  });

  it("estimates the step picker's sessions from a slice of them", async () => {
    respond({ probed: 1240 });
    // The pickers' own search: environments and filter values.
    summariesSearch.mockResolvedValue({} as never);

    const steps = await getJourneySteps(search);

    expect(queries.get(JOURNEY_STEPS_SPAN_NAME)).toContain('attributes.session.id < "100"');
    expect(steps.steps).toEqual([{ step: { type: 'page', key: '/cart' }, sessions: 1600 }]);
    expect(steps.sessionShare).toBe(1 / 16);
  });
});
