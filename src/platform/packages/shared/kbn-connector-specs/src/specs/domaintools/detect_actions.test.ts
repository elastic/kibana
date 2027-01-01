/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DomainToolsConnector } from './domaintools';
import { API, httpError, mockClient, ok, parse, run, sentGetUrl } from './test_helpers';

const DETECT = `${API}/v1/iris-detect`;
const idList = (length: number) => Array.from({ length }, (_, i) => `wd-${i}`);

describe('irisDetectListMonitors', () => {
  it('reads one page of monitors with the counts window', async () => {
    const page = { monitors: [{ id: 'mon-1', term: 'example', state: 'active' }], total_count: 1 };
    mockClient.get.mockResolvedValue(ok(page));

    const result = await run('irisDetectListMonitors', {
      limit: 100,
      offset: 0,
      includeCounts: true,
      datetimeCountsSince: -86400,
    });

    expect(sentGetUrl()).toBe(
      `${DETECT}/monitors/?limit=100&offset=0&include_counts=true&datetime_counts_since=-86400`
    );
    expect(result).toEqual(page);
  });
});

describe('irisDetectGetNewDomains', () => {
  it('sends the risk score bands as bracketed keys, one per value', async () => {
    const page = { watchlist_domains: [{ id: 'wd-1', domain: 'examp1e.com', state: 'new' }] };
    mockClient.get.mockResolvedValue(ok(page));

    const result = await run('irisDetectGetNewDomains', {
      monitorId: 'mon-1',
      limit: 50,
      offset: 50,
      preview: true,
      discoveredSince: '2026-12-01T00:00:00Z',
      includeDomainData: true,
      riskScoreRanges: ['70-99', '100-100'],
    });

    expect(sentGetUrl()).toBe(
      `${DETECT}/domains/new/?monitor_id=mon-1&limit=50&offset=50&preview=true` +
        '&discovered_since=2026-12-01T00:00:00Z&include_domain_data=true' +
        '&risk_score_ranges%5B%5D=70-99&risk_score_ranges%5B%5D=100-100'
    );
    expect(result).toEqual(page);
  });

  it('reads at most 5 days back, in whole seconds', () => {
    const since = (discoveredSince: unknown) =>
      parse('irisDetectGetNewDomains', { discoveredSince }).success;
    expect(since(-432000)).toBe(true);
    expect(since(-432001)).toBe(false);
    expect(since('2026-12-01T00:00:00.000Z')).toBe(false);
  });

  it('throws an undocumented hourly-limit status as received', async () => {
    mockClient.get.mockRejectedValue(httpError(429));

    await expect(run('irisDetectGetNewDomains', {})).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });
});

describe('irisDetectGetBlocklistDomains', () => {
  it('asks for blocked domains by default', async () => {
    const page = { watchlist_domains: [{ id: 'wd-1', escalations: [{ type: 'blocked' }] }] };
    mockClient.get.mockResolvedValue(ok(page));

    const result = await run('irisDetectGetBlocklistDomains', {});

    expect(sentGetUrl()).toBe(`${DETECT}/domains/watched/?limit=25&escalation_types%5B%5D=blocked`);
    expect(result).toEqual(page);
  });

  it('reads Google Web Risk escalations for one monitor', async () => {
    mockClient.get.mockResolvedValue(ok({ watchlist_domains: [] }));

    await run('irisDetectGetBlocklistDomains', {
      monitorId: 'mon-1',
      escalationType: 'google_safe',
      escalatedSince: -3600,
      limit: 100,
    });

    expect(sentGetUrl()).toBe(
      `${DETECT}/domains/watched/?monitor_id=mon-1&limit=100&escalated_since=-3600&escalation_types%5B%5D=google_safe`
    );
  });
});

describe('Iris Detect triage', () => {
  const ids = ['wd-1', 'wd-2'];

  it.each([
    ['irisDetectEscalateDomains', 'google_safe'],
    ['irisDetectBlocklistDomains', 'blocked'],
  ])('%s posts the ids with escalation type %s', async (action, escalationType) => {
    const answer = { escalations: [{ watchlist_domain_id: 'wd-1' }] };
    mockClient.post.mockResolvedValue(ok(answer));

    const result = await run(action, { watchlistDomainIds: ids });

    expect(mockClient.post).toHaveBeenCalledWith(`${DETECT}/escalations/`, {
      watchlist_domain_ids: ['wd-1', 'wd-2'],
      escalation_type: escalationType,
    });
    expect(result).toEqual(answer);
  });

  it('irisDetectIgnoreDomains patches the ids to the ignored state', async () => {
    const answer = { watchlist_domains: [{ id: 'wd-1', state: 'ignored' }] };
    mockClient.patch.mockResolvedValue(ok(answer));

    const result = await run('irisDetectIgnoreDomains', { watchlistDomainIds: ids });

    expect(mockClient.patch).toHaveBeenCalledWith(`${DETECT}/domains/`, {
      watchlist_domain_ids: ['wd-1', 'wd-2'],
      state: 'ignored',
    });
    expect(result).toEqual(answer);
  });

  it('irisDetectIgnoreDomains with state watched moves the ids back to Watched', async () => {
    mockClient.patch.mockResolvedValue(
      ok({ watchlist_domains: [{ id: 'wd-1', state: 'watched' }] })
    );

    await run('irisDetectIgnoreDomains', { watchlistDomainIds: ['wd-1'], state: 'watched' });

    expect(mockClient.patch).toHaveBeenCalledWith(`${DETECT}/domains/`, {
      watchlist_domain_ids: ['wd-1'],
      state: 'watched',
    });
  });

  it('throws the validation error for an unknown id once, without retrying', async () => {
    mockClient.post.mockRejectedValue(httpError(422, { error: { summary: 'Invalid id' } }));

    await expect(
      run('irisDetectEscalateDomains', { watchlistDomainIds: ['unknown'] })
    ).rejects.toMatchObject({ response: { status: 422 } });
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });

  it('takes at most 10 ids to escalate and 100 to block or ignore, and no other input', () => {
    const accepts = (action: string, length: number) =>
      parse(action, { watchlistDomainIds: idList(length) }).success;
    expect(accepts('irisDetectEscalateDomains', 10)).toBe(true);
    expect(accepts('irisDetectEscalateDomains', 11)).toBe(false);
    expect(accepts('irisDetectBlocklistDomains', 100)).toBe(true);
    expect(accepts('irisDetectBlocklistDomains', 101)).toBe(false);
    expect(accepts('irisDetectIgnoreDomains', 101)).toBe(false);
    const ignore = (extra: Record<string, unknown>) =>
      parse('irisDetectIgnoreDomains', { watchlistDomainIds: ['x'], ...extra }).success;
    expect(ignore({ state: 'watched' })).toBe(true);
    expect(ignore({ state: 'new' })).toBe(false);
    expect(ignore({ status: 'watched' })).toBe(false);
  });

  it('keeps the triage actions away from agents', () => {
    for (const action of [
      'irisDetectEscalateDomains',
      'irisDetectBlocklistDomains',
      'irisDetectIgnoreDomains',
    ]) {
      expect(DomainToolsConnector.actions[action]).toMatchObject({
        isTool: false,
        scope: 'destroy',
      });
    }
  });
});

describe('Iris Detect lists', () => {
  it('offers the monitor list to agents and keeps the hourly domain lists for workflows', () => {
    expect(DomainToolsConnector.actions.irisDetectListMonitors).toMatchObject({
      isTool: true,
      scope: 'read',
    });
    for (const action of ['irisDetectGetNewDomains', 'irisDetectGetBlocklistDomains']) {
      expect(DomainToolsConnector.actions[action]).toMatchObject({ isTool: false, scope: 'read' });
    }
  });

  it('asks for a page of 25 by default', () => {
    for (const action of [
      'irisDetectListMonitors',
      'irisDetectGetNewDomains',
      'irisDetectGetBlocklistDomains',
    ]) {
      expect(parse(action, {}).data).toMatchObject({ limit: 25 });
    }
  });
});
