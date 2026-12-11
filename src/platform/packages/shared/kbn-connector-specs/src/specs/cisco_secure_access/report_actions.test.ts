/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CiscoSecureAccess } from './cisco_secure_access';
import { API, ctx, httpError, mockClient, parse, run } from './test_helpers';

// The test connector has no reporting data region saved, so the us default applies.
const REPORTS = `${API}/reports.us/v2`;
const WINDOW = { from: '-1days', to: 'now' };

describe('report actions', () => {
  it('listActivity reads one activity type with the filters under their vendor names', async () => {
    mockClient.get.mockResolvedValueOnce({
      data: { data: [{ domain: 'a.example.com' }], meta: {} },
    });
    const result = await run('listActivity', {
      type: 'proxy',
      ...WINDOW,
      identityIds: '1,2',
      urls: 'https://a.example.com/x',
      verdict: 'blocked',
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${REPORTS}/activity/proxy`, {
      maxRedirects: 0,
      params: {
        from: '-1days',
        to: 'now',
        urls: 'https://a.example.com/x',
        identityids: '1,2',
        verdict: 'blocked',
        limit: 100,
        offset: 0,
      },
    });
    expect(result).toEqual({ data: [{ domain: 'a.example.com' }], meta: {} });
  });

  it('listActivity refuses filters the activity type does not take', async () => {
    await expect(
      run('listActivity', { type: 'firewall', ...WINDOW, domains: 'a.com', urls: 'u' })
    ).rejects.toThrow('listActivity: domains, urls cannot be used with type firewall');
    await expect(run('listActivity', { type: 'dns', ...WINDOW, urls: 'u' })).rejects.toThrow(
      'listActivity: urls cannot be used with type dns'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('listActivity needs from and to', () => {
    expect(parse('listActivity', { type: 'dns', from: '-1days' }).error?.issues[0].path).toEqual([
      'to',
    ]);
    expect(
      parse('listActivity', { type: 'dns', from: ' ', to: 'now' }).error?.issues[0].path
    ).toEqual(['from']);
  });

  it('listActivity throws the vendor 400 for a rejected time range', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(400, { message: 'bad from' }));
    await expect(run('listActivity', { type: 'dns', ...WINDOW })).rejects.toMatchObject({
      response: { status: 400, data: { message: 'bad from' } },
    });
  });

  it.each([
    ['listTopThreats', '/top-threats'],
    ['listTopDestinations', '/top-destinations'],
    ['listTopIdentities', '/top-identities'],
  ])('%s reads %s with limit and offset', async (action, path) => {
    mockClient.get.mockResolvedValueOnce({ data: { data: [{ rank: 1 }] } });
    const result = await run(action, { ...WINDOW, threats: 'Trojan', limit: 5, offset: 10 });
    expect(mockClient.get).toHaveBeenCalledWith(`${REPORTS}${path}`, {
      maxRedirects: 0,
      params: { ...WINDOW, threats: 'Trojan', limit: 5, offset: 10 },
    });
    expect(result).toEqual({ data: [{ rank: 1 }] });
  });

  it('listTopCategories sends offset and no limit', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { data: [] } });
    await run('listTopCategories', WINDOW);
    expect(mockClient.get).toHaveBeenCalledWith(`${REPORTS}/top-categories`, {
      maxRedirects: 0,
      params: { ...WINDOW, offset: 0 },
    });
  });

  it('getSummary sends the time range and filters only', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { data: { requests: 10 } } });
    const result = await run('getSummary', { ...WINDOW, ip: '10.0.0.1' });
    expect(mockClient.get).toHaveBeenCalledWith(`${REPORTS}/summary`, {
      maxRedirects: 0,
      params: { ...WINDOW, ip: '10.0.0.1' },
    });
    expect(result).toEqual({ data: { requests: 10 } });
  });

  it('listUsers sends search and identitytypes', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { data: [{ id: 1, label: 'Ann' }] } });
    await run('listUsers', { search: 'ann', identityTypes: 'directory_user' });
    expect(mockClient.get).toHaveBeenCalledWith(`${REPORTS}/identities`, {
      maxRedirects: 0,
      params: { limit: 100, offset: 0, search: 'ann', identitytypes: 'directory_user' },
    });
  });

  it('reads reports from the eu reporting data region of the API host when it is configured', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { data: [] } });
    const euCtx = {
      ...ctx,
      config: { region: 'global', reportingRegion: 'eu' },
    } as unknown as ActionContext;
    const action = CiscoSecureAccess.actions.listTopThreats;
    await action.handler(euCtx, action.input.parse(WINDOW));
    expect(mockClient.get).toHaveBeenCalledWith(
      'https://api.sse.cisco.com/reports.eu/v2/top-threats',
      { maxRedirects: 0, params: { ...WINDOW, limit: 100, offset: 0 } }
    );
  });

  it('adds the reporting data region hint to a report redirect error and keeps the response', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(302, { location: 'elsewhere' }));
    await expect(run('getSummary', WINDOW)).rejects.toMatchObject({
      message:
        "Cisco Secure Access redirected the report request: the organization's report data is not in the us reporting data region. Set the connector's Reporting data region to the Data Storage location in Secure Access (Admin, Log Management). Request failed with status code 302",
      response: { status: 302, data: { location: 'elsewhere' } },
    });
  });

  it('report limits stop at 5000', () => {
    expect(parse('listUsers', { limit: 5000 }).success).toBe(true);
    expect(parse('listUsers', { limit: 5001 }).error?.issues[0].path).toEqual(['limit']);
  });
});
