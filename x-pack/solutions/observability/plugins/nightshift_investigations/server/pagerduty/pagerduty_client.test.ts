/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createPagerDutyClient,
  PagerDutyRequestError,
  PAGERDUTY_PAGE_SIZE,
  type ExecutePagerDutyRequest,
} from './pagerduty_client';

const team = (n: number) => ({ id: `T${n}`, name: `Team ${n}` });

/** A PagerDuty behind an HTTP connector: offset paging, wrapped as the connector returns it. */
const createFakePagerDuty = (rows: Array<ReturnType<typeof team>>) => {
  const calls: Array<Parameters<ExecutePagerDutyRequest>[0]> = [];
  const execute: ExecutePagerDutyRequest = async (call) => {
    calls.push(call);
    const offset = Number(call.query?.offset ?? 0);
    const limit = Number(call.query?.limit ?? PAGERDUTY_PAGE_SIZE);
    const page = rows.slice(offset, offset + limit);
    return {
      status: 'ok',
      data: { status: 200, data: { teams: page, more: offset + limit < rows.length } },
    };
  };
  return { execute, calls };
};

describe('createPagerDutyClient', () => {
  it('reads a list page by page through the connector until PagerDuty says there is no more', async () => {
    const rows = Array.from({ length: PAGERDUTY_PAGE_SIZE * 2 + 3 }, (_, n) => team(n));
    const { execute, calls } = createFakePagerDuty(rows);

    const teams = await createPagerDutyClient({ execute }).list('/teams');

    expect(teams).toEqual(rows);
    expect(calls.map(({ query }) => query?.offset)).toEqual([
      0,
      PAGERDUTY_PAGE_SIZE,
      PAGERDUTY_PAGE_SIZE * 2,
    ]);
  });

  it('sends only the version header: the key stays in the connector secrets', async () => {
    const { execute, calls } = createFakePagerDuty([team(1)]);

    await createPagerDutyClient({ execute }).list('/services', { 'include[]': 'teams' });

    expect(calls[0]).toEqual({
      method: 'GET',
      path: '/services',
      query: { 'include[]': 'teams', limit: PAGERDUTY_PAGE_SIZE, offset: 0 },
      headers: { Accept: 'application/vnd.pagerduty+json;version=2' },
    });
    expect(JSON.stringify(calls)).not.toMatch(/authorization|token/i);
  });

  it('turns a bad key (HTTP 401) or a connector error into a PagerDutyRequestError', async () => {
    const unauthorized = createPagerDutyClient({
      execute: async () => ({ status: 'ok', data: { status: 401, data: {} } }),
    });
    const failing = createPagerDutyClient({
      execute: async () => ({
        status: 'error',
        message: 'an error occurred',
        serviceMessage: 'Request failed with status code 401',
      }),
    });

    await expect(unauthorized.list('/teams')).rejects.toThrow('PagerDuty answered with HTTP 401');
    await expect(failing.list('/teams')).rejects.toBeInstanceOf(PagerDutyRequestError);
    await expect(failing.list('/teams')).rejects.toThrow('status code 401');
  });
});
