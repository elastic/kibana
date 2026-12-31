/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { LOCAL_INDICES } from '../../../common/indices';
import { DEFAULT_STEP_SUGGESTIONS, MAX_STEP_SUGGESTIONS } from '../../../common/journeys';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import {
  getStepSuggestions,
  JOURNEY_STEP_DETAILS_SPAN_NAME,
  JOURNEY_STEP_SUGGESTIONS_SPAN_NAME,
  SESSIONS_PROBE_SPAN_SUFFIX,
} from './get_journey';
import { stepSuggestionsApplicationTabRouteParams } from '../application_tab_route';

jest.mock('../../lib/esql', () => ({
  ...jest.requireActual('../../lib/esql'),
  runEsql: jest.fn(),
}));

const RANKING_SPANS = ['page', 'click', 'action'].map(
  (kind) => `${JOURNEY_STEP_SUGGESTIONS_SPAN_NAME}_${kind}`
);
const isRanking = (query: string): boolean =>
  RANKING_SPANS.some((span) => query.startsWith(`${span}\n`));

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const HOUR = 3_600_000;

const search = {
  serviceName: 'shop',
  start: T0,
  end: T0 + 24 * HOUR,
  indices: LOCAL_INDICES,
  esClient: { search: jest.fn() },
} as unknown as ApplicationSearch;

describe('getStepSuggestions', () => {
  const queries: string[] = [];

  beforeEach(() => {
    queries.length = 0;
    jest
      .mocked(runEsql)
      .mockImplementation(async (_client, operationName, query: ComposerQuery) => {
        const text = query.toRequest().query;
        queries.push(`${operationName}\n${text}`);
        if (operationName.endsWith(SESSIONS_PROBE_SPAN_SUFFIX)) return [{ sessions: 10 }] as never;
        if (operationName === JOURNEY_STEP_DETAILS_SPAN_NAME) {
          return [
            {
              step: 'click:#buy',
              tag: 'button',
              name: 'Place order',
              name_source: 'text',
              page: '/cart',
            },
            { step: 'click:#plain', tag: 'div', name: null, name_source: null, page: '/cart' },
            {
              step: 'action:cart.add',
              tag: null,
              name: null,
              name_source: null,
              page: null,
            },
          ] as never;
        }
        if (operationName.startsWith(`${JOURNEY_STEP_SUGGESTIONS_SPAN_NAME}_`)) {
          if (operationName.endsWith('_page')) {
            return [{ step: 'page:/cart', sessions: 9 }] as never;
          }
          if (operationName.endsWith('_click')) {
            return [
              { step: 'click:#buy', sessions: 7 },
              { step: 'click:#plain', sessions: 3 },
            ] as never;
          }
          return [{ step: 'action:cart.add', sessions: 5 }] as never;
        }
        return [] as never;
      });
  });

  afterEach(() => jest.mocked(runEsql).mockReset());

  it('lists the routes, clicks and actions apart, with their sessions', async () => {
    const suggestions = await getStepSuggestions(search, 10);

    expect(suggestions.routes).toEqual([{ step: { type: 'page', key: '/cart' }, sessions: 9 }]);
    expect(suggestions.actions).toEqual([
      { step: { type: 'action', key: 'cart.add' }, sessions: 5, details: {} },
    ]);
    expect(suggestions).not.toHaveProperty('sessionShare');
  });

  it('names a click by its readable name and says where the name comes from, or leaves it to its selector', async () => {
    const { clicks } = await getStepSuggestions(search, 10);

    expect(clicks).toEqual([
      {
        step: { type: 'click', key: '#buy' },
        sessions: 7,
        details: { tagName: 'button', name: 'Place order', nameSource: 'text', page: '/cart' },
      },
      {
        step: { type: 'click', key: '#plain' },
        sessions: 3,
        details: { tagName: 'div', page: '/cart' },
      },
    ]);
  });

  it('asks for as many of each kind as `size`', async () => {
    await getStepSuggestions(search, 7);

    const rankings = queries.filter(isRanking);
    expect(rankings).toHaveLength(3);
    for (const ranking of rankings) {
      expect(ranking).toContain('LIMIT 7');
    }
  });

  it('traces the ranking of each kind apart, so that a slow one can be told', async () => {
    await getStepSuggestions(search, 10);

    const spans = queries.filter(isRanking).map((query) => query.split('\n')[0]);
    expect(spans.sort()).toEqual([...RANKING_SPANS].sort());
  });

  it('reads the details of the steps in the same filters as it ranks them', async () => {
    await getStepSuggestions(
      { ...search, filters: { browser: [{ value: 'Chrome', exclude: false }] } },
      10
    );

    const reads = queries.filter(
      (query) => query.startsWith(`${JOURNEY_STEP_DETAILS_SPAN_NAME}\n`) || isRanking(query)
    );
    expect(reads).toHaveLength(4);
    for (const read of reads) {
      expect(read).toContain('"Chrome"');
    }
  });
});

describe('the step suggestions params', () => {
  const parse = (query: object) =>
    stepSuggestionsApplicationTabRouteParams.safeParse({
      path: { serviceName: 'shop' },
      query: { start: '2026-12-17T00:00:00.000Z', end: '2026-12-18T00:00:00.000Z', ...query },
    });

  it('lists a few suggestions of each kind by default', () => {
    const result = parse({});

    expect(result.success && result.data.query.size).toBe(DEFAULT_STEP_SUGGESTIONS);
  });

  it('bounds how many it lists', () => {
    expect(parse({ size: String(MAX_STEP_SUGGESTIONS) }).success).toBe(true);
    expect(parse({ size: String(MAX_STEP_SUGGESTIONS + 1) }).success).toBe(false);
    expect(parse({ size: '0' }).success).toBe(false);
  });
});
