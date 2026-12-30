/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_FUNNEL_WINDOW, type FunnelDefinition } from '../../../common/funnels';
import { LOCAL_INDICES } from '../../../common/indices';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import { funnelColumn, funnelIdentityColumn, type FunnelRow } from './funnel_query';
import { FUNNEL_SPAN_NAME, getFunnel, toFunnelSteps } from './get_funnel';

jest.mock('../../lib/esql', () => ({
  ...jest.requireActual('../../lib/esql'),
  runEsql: jest.fn(),
}));

const definition: FunnelDefinition = {
  steps: [
    { id: 'cart', matches: [{ step: { type: 'page', key: '/cart' }, mode: 'is' }] },
    { id: 'buy', matches: [{ step: { type: 'click', key: '#buy' }, mode: 'is' }] },
    { id: 'paid', matches: [{ step: { type: 'action', key: 'paid' }, mode: 'is' }] },
  ],
  countBy: { type: 'user' },
  scope: 'acrossSessions',
  window: DEFAULT_FUNNEL_WINDOW,
};

const row: FunnelRow = {
  [funnelColumn('reached', 0)]: 200,
  [funnelColumn('reached', 1)]: 100,
  [funnelColumn('reached', 2)]: 25,
  [funnelColumn('sessions', 0)]: 260,
  [funnelColumn('sessions', 1)]: 130,
  [funnelColumn('sessions', 2)]: 30,
  [funnelColumn('median', 1)]: 4000,
  [funnelColumn('p90', 1)]: 20_000,
  [funnelColumn('median', 2)]: null,
  [funnelColumn('p90', 2)]: null,
  [funnelIdentityColumn('user')]: 120,
  [funnelIdentityColumn('anonymous')]: 30,
  [funnelIdentityColumn('session')]: 50,
  [funnelIdentityColumn('attribute')]: 0,
};

const search = {
  serviceName: 'shop',
  start: 0,
  end: 1000,
  indices: LOCAL_INDICES,
  esClient: { esql: jest.fn() },
} as unknown as ApplicationSearch;

describe('toFunnelSteps', () => {
  it('has the conversion from the first and the previous step and the drop-off of each', () => {
    expect(toFunnelSteps(row, definition)).toEqual([
      {
        id: 'cart',
        reached: 200,
        sessions: 260,
        conversionFromFirst: 1,
        conversionFromPrevious: 1,
        dropOff: 0,
        medianMs: null,
        p90Ms: null,
      },
      {
        id: 'buy',
        reached: 100,
        sessions: 130,
        conversionFromFirst: 0.5,
        conversionFromPrevious: 0.5,
        dropOff: 100,
        medianMs: 4000,
        p90Ms: 20_000,
      },
      {
        id: 'paid',
        reached: 25,
        sessions: 30,
        conversionFromFirst: 0.125,
        conversionFromPrevious: 0.25,
        dropOff: 75,
        medianMs: null,
        p90Ms: null,
      },
    ]);
  });

  it('has no conversion where nobody reached the step before', () => {
    const steps = toFunnelSteps(
      { [funnelColumn('reached', 0)]: 0, [funnelColumn('reached', 1)]: 0 },
      definition
    );

    expect(
      steps.map(({ conversionFromFirst, conversionFromPrevious, dropOff }) => [
        conversionFromFirst,
        conversionFromPrevious,
        dropOff,
      ])
    ).toEqual([
      [0, 1, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });
});

describe('getFunnel', () => {
  afterEach(() => jest.mocked(runEsql).mockReset());

  it('runs one query and answers with the steps, how many are people and that it is exact', async () => {
    jest.mocked(runEsql).mockResolvedValue([row] as never);

    const funnel = await getFunnel(search, definition);

    expect(runEsql).toHaveBeenCalledTimes(1);
    expect(jest.mocked(runEsql).mock.calls[0][1]).toBe(FUNNEL_SPAN_NAME);
    expect(funnel.serviceName).toBe('shop');
    expect(funnel.countBy).toEqual({ type: 'user' });
    expect(funnel.steps.map(({ reached }) => reached)).toEqual([200, 100, 25]);
    expect(funnel.identifiedShare).toBe(0.75);
    expect(funnel.sampling).toEqual({ rate: 1, sampled: false, key: 'identity' });
  });

  it('has the counts of a funnel nobody started', async () => {
    jest.mocked(runEsql).mockResolvedValue([]);

    const funnel = await getFunnel(search, definition);

    expect(funnel.steps.map(({ reached }) => reached)).toEqual([0, 0, 0]);
    expect(funnel.identifiedShare).toBe(0);
  });

  it('counts all the values of an attribute as identified, and no session as a person', async () => {
    jest.mocked(runEsql).mockResolvedValue([row] as never);
    const byAttribute = await getFunnel(search, {
      ...definition,
      countBy: { type: 'attribute', field: 'attributes.elastic.attributes.account' },
    });

    jest.mocked(runEsql).mockResolvedValue([
      {
        ...row,
        [funnelIdentityColumn('user')]: 0,
        [funnelIdentityColumn('anonymous')]: 0,
        [funnelIdentityColumn('session')]: 200,
      },
    ] as never);
    const bySession = await getFunnel(search, { ...definition, countBy: { type: 'session' } });

    expect(byAttribute.identifiedShare).toBe(1);
    expect(bySession.identifiedShare).toBe(0);
  });
});
