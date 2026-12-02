/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, mockClient, run, USER_ID } from './test_helpers';

const RANGE = { startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00+01:00' };
const TIME_FILTER =
  'recordedAt ge "2026-11-01T00:00:00.000Z" and recordedAt lt "2026-11-01T23:00:00.000Z"';

describe('searchAuditActivities', () => {
  it('posts the time range filter and limit and returns the activities', async () => {
    mockClient.post.mockResolvedValueOnce({
      data: { count: 1, size: 1, _embedded: { activities: [{ id: 'a-1', _links: {} }] } },
    });
    const result = await run('searchAuditActivities', { ...RANGE, limit: 50 });
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/activities`, {
      filter: TIME_FILTER,
      limit: 50,
    });
    expect(result).toEqual({ next: null, count: 1, size: 1, activities: [{ id: 'a-1' }] });
  });

  it.each([
    ['actorUserId', USER_ID, `actors.user.id eq "${USER_ID}"`],
    ['resourceId', USER_ID, `resources.id eq "${USER_ID}"`],
    ['actionType', 'USER.ACCESS_ALLOWED', 'action.type eq "USER.ACCESS_ALLOWED"'],
  ])('adds the %s clause to the filter', async (key, value, clause) => {
    mockClient.post.mockResolvedValueOnce({ data: {} });
    await run('searchAuditActivities', { ...RANGE, [key]: value });
    expect(mockClient.post.mock.calls[0][1]).toEqual({ filter: `${TIME_FILTER} and ${clause}` });
  });

  it('reads the next page with GET on the next link', async () => {
    const next = `${API}/activities?cursor=abc`;
    mockClient.get.mockResolvedValueOnce({ data: {} });
    await run('searchAuditActivities', { nextLink: next });
    expect(mockClient.get).toHaveBeenCalledWith(next);
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('refuses a search without a time range', async () => {
    await expect(run('searchAuditActivities', { actorUserId: USER_ID })).rejects.toThrow(
      'startTime and endTime are required'
    );
  });

  it('refuses an end time before the start time', async () => {
    await expect(
      run('searchAuditActivities', { startTime: RANGE.endTime, endTime: RANGE.startTime })
    ).rejects.toThrow('endTime must be after startTime');
  });

  it('refuses two filters', async () => {
    await expect(
      run('searchAuditActivities', { ...RANGE, actorUserId: USER_ID, resourceId: USER_ID })
    ).rejects.toThrow('at most one of actorUserId, resourceId, actionType');
  });

  it('refuses a time without a zone', async () => {
    await expect(
      run('searchAuditActivities', { ...RANGE, startTime: '2026-11-01T00:00:00' })
    ).rejects.toThrow();
  });

  it('refuses a limit above the maximum', async () => {
    await expect(run('searchAuditActivities', { ...RANGE, limit: 1001 })).rejects.toThrow();
  });

  it('throws the platform error when PingOne rejects the search', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(400));
    await expect(run('searchAuditActivities', RANGE)).rejects.toThrow('status code 400');
  });
});
