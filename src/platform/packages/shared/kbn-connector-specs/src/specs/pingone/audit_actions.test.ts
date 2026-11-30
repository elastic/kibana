/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { NEXT_LINK_MAX } from './constants';
import {
  API,
  dropLinks,
  httpError,
  ok,
  parseInput,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const ACTIVITIES_URL = `${API}/activities`;
const RANGE = { startTime: '2026-11-01T05:30:00+05:30', endTime: '2026-11-02T00:00:00Z' };
const TIME_FILTER =
  'recordedAt ge "2026-11-01T00:00:00.000Z" and recordedAt lt "2026-11-02T00:00:00.000Z"';
const activity = {
  _links: { self: { href: `${ACTIVITIES_URL}/a1` } },
  id: 'a1',
  recordedAt: '2026-11-01T10:00:00.000Z',
  action: { type: 'USER.ACCESS_ALLOWED', description: 'User Access Allowed' },
  actors: { user: { id: USER_ID, name: 'alice' } },
  resources: [{ type: 'USER', id: USER_ID }],
  result: { status: 'SUCCESS' },
};

describe('searchAuditActivities', () => {
  it('posts the time range in UTC, with no limit unless one is given', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { activities: [activity] } }));
    await expect(run('searchAuditActivities', RANGE)).resolves.toEqual({
      next: null,
      count: null,
      size: null,
      activities: [dropLinks(activity)],
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ method: 'POST', url: ACTIVITIES_URL, maxRedirects: 0 });
    expect(sent().data).toEqual({ filter: TIME_FILTER });
    expect(sent().params).toBeUndefined();
  });

  it.each([
    ['actorUserId', USER_ID, `actors.user.id eq "${USER_ID}"`],
    ['resourceId', USER_ID, `resources.id eq "${USER_ID}"`],
    ['actionType', 'PASSWORD.UNLOCKED', 'action.type eq "PASSWORD.UNLOCKED"'],
  ])('adds one %s clause with and', async (field, value, clause) => {
    request.mockResolvedValueOnce(ok({ _embedded: { activities: [] } }));
    await run('searchAuditActivities', { ...RANGE, [field]: value, limit: 50 });
    expect(sent().data).toEqual({ filter: `${TIME_FILTER} and ${clause}`, limit: 50 });
  });

  it('returns the next link of a page', async () => {
    const next = `${ACTIVITIES_URL}?cursor=Zm9v`;
    request.mockResolvedValueOnce(
      ok({ _links: { next: { href: next } }, _embedded: { activities: [] } })
    );
    await expect(run('searchAuditActivities', RANGE)).resolves.toMatchObject({ next });
  });

  it.each([
    ['has no cursor', `${ACTIVITIES_URL}?limit=100`],
    ['has an empty cursor', `${ACTIVITIES_URL}?cursor=`],
    ['points to another host', 'https://evil.example.com/v1/environments/x/activities?cursor=abc'],
    ['points to another path', `${API}/users?cursor=abc`],
    ['adds its own filter', `${ACTIVITIES_URL}?cursor=abc&filter=x`],
  ])('fails the read when the returned next link %s', async (_name, next) => {
    request.mockResolvedValueOnce(
      ok({ _links: { next: { href: next } }, _embedded: { activities: [] } })
    );
    await expect(run('searchAuditActivities', RANGE)).rejects.toThrow(
      'PingOne returned a next link that cannot be followed'
    );
  });

  it('returns a next link of exactly the input length limit and fails one character over it', async () => {
    const fill = NEXT_LINK_MAX - `${ACTIVITIES_URL}?cursor=`.length;
    const atLimit = `${ACTIVITIES_URL}?cursor=${'a'.repeat(fill)}`;
    request.mockResolvedValueOnce(
      ok({ _links: { next: { href: atLimit } }, _embedded: { activities: [] } })
    );
    await expect(run('searchAuditActivities', RANGE)).resolves.toMatchObject({ next: atLimit });
    request.mockResolvedValueOnce(
      ok({ _links: { next: { href: `${atLimit}a` } }, _embedded: { activities: [] } })
    );
    await expect(run('searchAuditActivities', RANGE)).rejects.toThrow(
      'PingOne returned a next link that cannot be followed'
    );
  });

  it('reads a nextLink with GET, unchanged and without a body', async () => {
    const link = `${ACTIVITIES_URL}?cursor=Zm9v`;
    request.mockResolvedValueOnce(ok({ _embedded: { activities: [] } }));
    await run('searchAuditActivities', { nextLink: link });
    expect(sent()).toMatchObject({ method: 'GET', url: link, params: undefined, data: undefined });
  });

  it('refuses a nextLink that adds its own filter to the search and sends no request', async () => {
    await expect(
      run('searchAuditActivities', { nextLink: `${ACTIVITIES_URL}?cursor=Zm9v&filter=x` })
    ).rejects.toThrow(
      'nextLink may carry only the cursor, limit and expand parameters, not filter'
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('refuses a nextLink outside the activities path and sends no request', async () => {
    await expect(
      run('searchAuditActivities', { nextLink: `${API}/users?cursor=x` })
    ).rejects.toThrow(/nextLink must point to/);
    expect(request).not.toHaveBeenCalled();
  });

  it('returns the narrow-the-range answer of PingOne unchanged', async () => {
    request.mockRejectedValueOnce(
      httpError(
        400,
        vendorError(
          'INVALID_DATA',
          'Request cannot be served for the given filter. Narrow the time range and try again.'
        )
      )
    );
    await expect(run('searchAuditActivities', RANGE)).rejects.toThrow(
      'Narrow the time range and try again.'
    );
  });

  it('names audit_reporting:read:activity on a 403', async () => {
    request.mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    await expect(run('searchAuditActivities', RANGE)).rejects.toThrow(
      'needs audit_reporting:read:activity'
    );
  });
});

describe('searchAuditActivities input rules', () => {
  it.each([
    ['no time range', {}, 'startTime and endTime are required'],
    ['only a start', { startTime: RANGE.startTime }, 'startTime and endTime are required'],
    [
      'an end before the start',
      { startTime: RANGE.endTime, endTime: RANGE.startTime },
      'endTime must be after startTime',
    ],
    [
      'an end equal to the start',
      { startTime: RANGE.endTime, endTime: RANGE.endTime },
      'endTime must be after startTime',
    ],
    [
      'two filter groups',
      { ...RANGE, actorUserId: USER_ID, actionType: 'USER.ACCESS_ALLOWED' },
      'at most one of actorUserId, resourceId, actionType',
    ],
    [
      'a nextLink with a range',
      { ...RANGE, nextLink: `${ACTIVITIES_URL}?cursor=x` },
      'give it alone',
    ],
    [
      'a date without a time zone',
      { startTime: '2026-11-01T00:00:00', endTime: RANGE.endTime },
      'with a time zone',
    ],
    [
      '31 February',
      { startTime: '2026-02-31T00:00:00Z', endTime: RANGE.endTime },
      'with a time zone',
    ],
    ['hour 24', { startTime: '2026-11-01T24:00:00Z', endTime: RANGE.endTime }, 'with a time zone'],
    [
      'a lower-case action type',
      { ...RANGE, actionType: 'user.access_allowed' },
      'capital letters',
    ],
    ['a quote in the action type', { ...RANGE, actionType: 'USER" or "1' }, 'capital letters'],
    ['an unknown field', { ...RANGE, userId: USER_ID }, 'userId'],
  ])('refuses %s', (_name, input, message) => {
    const result = parseInput('searchAuditActivities', input);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain(message);
  });

  it('trims a padded actor id before checking it', () => {
    const result = parseInput('searchAuditActivities', { ...RANGE, actorUserId: ` ${USER_ID} ` });
    expect(result.success && result.data.actorUserId).toBe(USER_ID);
  });
});
