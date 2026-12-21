/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { nextOffsetFromTotal } from './client';
import { ListSessionsInputSchema, SESSIONS_DEFAULT_LIMIT, SessionIdInputSchema } from './types';
import { BASE, httpError, createContext, run, sent } from './test_helpers';

describe('Idira PAM SaaS connector', () => {
  const session = {
    SessionGuid: '7c1e7d6e-1111-2222-3333-444455556666',
    SessionID: '12_45',
    RiskScore: 87.5,
    IsLive: true,
    SafeName: 'SOC-Servers',
    User: 'jsmith',
    AccountUsername: 'svc-backup',
    AccountAddress: '10.0.0.5',
    Start: 1767225600,
    CanTerminate: true,
    CanSuspend: true,
  };

  describe.each([
    ['listLiveSessions', 'LiveSessions'],
    ['listRecordings', 'Recordings'],
  ] as const)('%s', (action, field) => {
    it('sends the default page size and returns value, count and nextOffset', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { [field]: [session], Total: 30 } });

      await expect(run(action, ctx, {})).resolves.toEqual({
        value: [session],
        count: 30,
        nextOffset: 1,
      });
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/${field}`,
        params: {
          FromTime: undefined,
          ToTime: undefined,
          Safe: undefined,
          Search: undefined,
          Activities: undefined,
          Sort: undefined,
          offset: 0,
          Limit: SESSIONS_DEFAULT_LIMIT,
        },
        data: undefined,
      });
    });

    it('passes every filter, the sort, the offset and the limit', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { [field]: [], Total: 0 } });

      await expect(
        run(action, ctx, {
          fromTime: 1767225600,
          toTime: 1767229200,
          safeName: 'SOC-Servers',
          search: '  svc-backup  ',
          activities: 'Connect',
          sort: '-RiskScore',
          offset: 50,
          limit: 10,
        })
      ).resolves.toEqual({ value: [], count: 0 });
      expect(request.mock.calls[0][0].params).toEqual({
        FromTime: 1767225600,
        ToTime: 1767229200,
        Safe: 'SOC-Servers',
        Search: 'svc-backup',
        Activities: 'Connect',
        Sort: '-RiskScore',
        offset: 50,
        Limit: 10,
      });
    });

    it(`fails when the answer is not a ${field} list`, async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: '<html><title>Sign in</title></html>' });

      await expect(run(action, ctx, {})).rejects.toThrow(
        `HTTP 200 and an HTML page titled "Sign in" instead of the ${field} list`
      );
    });

    it('names the permission on 403', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(403, { ErrorCode: 'PASWS013E', ErrorMessage: 'denied' }));

      await expect(run(action, ctx, {})).rejects.toThrow(
        'The service user lacks the permission to view the sessions of the safe.'
      );
    });
  });

  describe('ListSessionsInputSchema', () => {
    it.each([
      [{ fromTime: 20, toTime: 10 }, 'fromTime must not be later than toTime'],
      [{ sort: 'Password' }, 'Invalid option'],
      [{ limit: 0 }, ''],
      [{ limit: 1001 }, ''],
      [{ fromTime: 1.5 }, ''],
      [{ safeName: 'a/b' }, 'Safe names cannot contain'],
    ])('rejects %j', (input, message) => {
      const result = ListSessionsInputSchema.safeParse(input);
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain(message);
    });
  });

  describe.each([
    ['terminateSession', 'Terminate', 'Terminating'],
    ['suspendSession', 'Suspend', 'Suspending'],
    ['resumeSession', 'Resume', 'Suspending'],
  ] as const)('%s', (action, operation, list) => {
    it(`posts to /LiveSessions/{SessionGuid}/${operation} and returns the session ID`, async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: '' });

      await expect(run(action, ctx, { sessionId: session.SessionGuid })).resolves.toEqual({
        sessionId: session.SessionGuid,
      });
      expect(sent(request)).toEqual({
        method: 'POST',
        url: `${BASE}/LiveSessions/${session.SessionGuid}/${operation}`,
        params: undefined,
        data: undefined,
      });
    });

    it('names the live sessions setting on 403', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(403, { ErrorCode: 'PASWS013E', ErrorMessage: 'denied' }));

      await expect(run(action, ctx, { sessionId: 'abc' })).rejects.toThrow(
        `"${list} Live Sessions Users and Groups"`
      );
    });

    it('reports a session that is not live as not found', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(404, { ErrorCode: 'PASWS001E', ErrorMessage: 'gone' }));

      await expect(run(action, ctx, { sessionId: 'abc' })).rejects.toThrow(
        'Not found: live session abc'
      );
    });
  });

  it.each(['', '..', 'a/b'])('refuses the session ID %j', async (sessionId) => {
    const { ctx, request } = createContext();
    const parsed = SessionIdInputSchema.safeParse({ sessionId });
    if (parsed.success) {
      await expect(run('terminateSession', ctx, { sessionId })).rejects.toThrow(
        'cannot be used as a name or ID'
      );
    }
    expect(request).not.toHaveBeenCalled();
  });

  describe('nextOffsetFromTotal', () => {
    it.each([
      // total, offset, pageLength, limit, expected
      [30, 0, 25, 25, 25],
      [25, 0, 25, 25, undefined],
      [100, 10, 0, 25, undefined],
      [undefined, 0, 25, 25, 25],
      [undefined, 0, 24, 25, undefined],
    ])('Total %p, offset %p, %p items, limit %p gives %p', (total, offset, length, limit, next) => {
      expect(nextOffsetFromTotal(total, offset, length, limit)).toBe(next);
    });
  });
});
