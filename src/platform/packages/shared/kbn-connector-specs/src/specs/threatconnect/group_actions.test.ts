/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, IND_ID, REPEAT, httpError, mockClient, ok, parse, run, sent } from './test_helpers';

const GROUP_ID = 2251799813686001;

describe('group actions', () => {
  it('createGroup sends an Incident with status, event date and tags', async () => {
    ok({ data: { id: GROUP_ID }, status: 'Success' });
    await expect(
      run('createGroup', {
        type: 'Incident',
        name: 'soar incident',
        status: 'New',
        eventDate: '2026-12-22T10:00:00Z',
        tags: ['phishing'],
        owner: 'Elastic',
      })
    ).resolves.toEqual({ data: { id: GROUP_ID }, status: 'Success' });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/groups`,
      data: {
        type: 'Incident',
        name: 'soar incident',
        status: 'New',
        eventDate: '2026-12-22T10:00:00Z',
        tags: { data: [{ name: 'phishing' }] },
      },
      params: { owner: 'Elastic' },
      ...REPEAT,
    });
  });

  it('createGroup refuses status and eventDate on a Threat group', () => {
    const result = parse('createGroup', { type: 'Threat', name: 'x', status: 'New' });
    expect(result.error?.issues[0].message).toBe(
      'createGroup: status and eventDate are only valid for Incident and Event groups'
    );
    expect(parse('createGroup', { type: 'Threat', name: 'x' }).success).toBe(true);
    expect(parse('createGroup', { type: 'Report', name: 'x' }).success).toBe(false);
    expect(parse('createGroup', { type: 'Threat', name: 'x'.repeat(501) }).success).toBe(false);
  });

  it('associateIndicatorToGroup appends the indicator to the group', async () => {
    ok({ status: 'Success' });
    await run('associateIndicatorToGroup', { groupId: GROUP_ID, indicatorId: IND_ID });
    expect(sent()).toEqual({
      method: 'PUT',
      url: `${API}/groups/${GROUP_ID}`,
      data: { associatedIndicators: { data: [{ id: IND_ID }], mode: 'append' } },
    });
  });

  it('associateIndicatorToGroup throws the 404 of an unknown group', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(404, { message: `Unable to find group id=${GROUP_ID}` })
    );
    await expect(
      run('associateIndicatorToGroup', { groupId: GROUP_ID, indicatorId: IND_ID })
    ).rejects.toThrow(`associateIndicatorToGroup: 404 Unable to find group id=${GROUP_ID}`);
  });
});
