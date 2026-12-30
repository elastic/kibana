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
import { FUNNEL_PROBE_SPAN_SUFFIX, FUNNEL_SPAN_NAME, getFunnel, toFunnelSteps } from './get_funnel';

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

  it('probes how many identities there are, then reads them all and answers that it is exact', async () => {
    jest.mocked(runEsql).mockResolvedValueOnce([{ identities: 10 }] as never);
    jest.mocked(runEsql).mockResolvedValueOnce([row] as never);

    const funnel = await getFunnel(search, definition);

    expect(runEsql).toHaveBeenCalledTimes(2);
    expect(jest.mocked(runEsql).mock.calls[0][1]).toBe(
      `${FUNNEL_SPAN_NAME}${FUNNEL_PROBE_SPAN_SUFFIX}`
    );
    expect(jest.mocked(runEsql).mock.calls[1][1]).toBe(FUNNEL_SPAN_NAME);
    expect(jest.mocked(runEsql).mock.calls[1][2].toRequest().query).not.toContain('MD5');
    expect(funnel.serviceName).toBe('shop');
    expect(funnel.countBy).toEqual({ type: 'user' });
    expect(funnel.steps.map(({ reached }) => reached)).toEqual([200, 100, 25]);
    expect(funnel.identifiedShare).toBe(0.75);
    expect(funnel.sampling).toEqual({ rate: 1, sampled: false, key: 'identity' });
  });

  describe('above the most identities counted exactly', () => {
    /** 64 identities in the probe's 1 / 256: about 16,400 in all, 4 times 4,000. */
    const probed = [{ identities: 64 }];

    it('reads a deterministic share of the identities and estimates the counts from it', async () => {
      jest.mocked(runEsql).mockResolvedValueOnce(probed as never);
      jest.mocked(runEsql).mockResolvedValueOnce([row] as never);

      const funnel = await getFunnel(search, definition, { maxIdentities: 4000 });

      const read = jest.mocked(runEsql).mock.calls[1][2].toRequest().query;
      expect(read).toContain('MD5(identity)');
      expect(funnel.sampling).toEqual({ rate: 0.25, sampled: true, key: 'identity' });
      expect(funnel.steps.map(({ reached }) => reached)).toEqual([800, 400, 100]);
      expect(funnel.steps.map(({ sessions }) => sessions)).toEqual([1040, 520, 120]);
    });

    it('keeps the conversion, the drop-off of the estimate and the durations as read', async () => {
      jest.mocked(runEsql).mockResolvedValueOnce(probed as never);
      jest.mocked(runEsql).mockResolvedValueOnce([row] as never);

      const { steps, identifiedShare } = await getFunnel(search, definition, {
        maxIdentities: 4000,
      });

      expect(steps.map(({ conversionFromFirst }) => conversionFromFirst)).toEqual([1, 0.5, 0.125]);
      expect(steps.map(({ dropOff }) => dropOff)).toEqual([0, 400, 300]);
      expect(steps[1].medianMs).toBe(4000);
      expect(identifiedShare).toBe(0.75);
    });

    it('slices a count of sessions by the session id, which is an index lookup', async () => {
      jest.mocked(runEsql).mockResolvedValueOnce(probed as never);
      jest.mocked(runEsql).mockResolvedValueOnce([row] as never);

      await getFunnel(
        search,
        { ...definition, countBy: { type: 'session' } },
        { maxIdentities: 4000 }
      );

      const read = jest.mocked(runEsql).mock.calls[1][2].toRequest().query;
      expect(read).toContain('attributes.session.id < "400"');
      expect(read).not.toContain('MD5');
    });

    it('reads every identity when there are no more than it allows', async () => {
      jest.mocked(runEsql).mockResolvedValueOnce(probed as never);
      jest.mocked(runEsql).mockResolvedValueOnce([row] as never);

      const funnel = await getFunnel(search, definition, { maxIdentities: 20_000 });

      expect(funnel.sampling).toEqual({ rate: 1, sampled: false, key: 'identity' });
      expect(funnel.steps.map(({ reached }) => reached)).toEqual([200, 100, 25]);
    });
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
