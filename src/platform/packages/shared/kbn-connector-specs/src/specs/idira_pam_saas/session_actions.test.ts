/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ListSessionsInputSchema, SessionIdInputSchema } from './types';
import { BASE, createContext, run, sent } from './test_helpers';

describe('Idira PAM SaaS session actions', () => {
  const SESSION_GUID = '7c1e7d6e-1111-2222-3333-444455556666';

  describe.each([
    ['listLiveSessions', 'LiveSessions'],
    ['listRecordings', 'Recordings'],
  ] as const)('%s', (action, field) => {
    it('sends every filter, the sort and the paging, and returns the page as the API sent it', async () => {
      const { ctx, request } = createContext();
      const page = { [field]: [{ SessionGuid: SESSION_GUID, RiskScore: 87.5 }], Total: 30 };
      request.mockResolvedValue({ status: 200, data: page });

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
      ).resolves.toEqual(page);
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/${field}`,
        params: {
          FromTime: 1767225600,
          ToTime: 1767229200,
          Safe: 'SOC-Servers',
          Search: 'svc-backup',
          Activities: 'Connect',
          Sort: '-RiskScore',
          offset: 50,
          Limit: 10,
        },
      });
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

  it.each([
    ['terminateSession', 'Terminate'],
    ['suspendSession', 'Suspend'],
    ['resumeSession', 'Resume'],
  ] as const)('%s posts to /%s and returns the session ID', async (action, operation) => {
    const { ctx, request } = createContext();
    request.mockResolvedValue({ status: 200, data: '' });

    await expect(run(action, ctx, { sessionId: SESSION_GUID })).resolves.toEqual({
      sessionId: SESSION_GUID,
    });
    expect(sent(request)).toEqual({
      method: 'POST',
      url: `${BASE}/LiveSessions/${SESSION_GUID}/${operation}`,
    });
  });

  it.each(['', '.', '..'])('rejects the session ID %j', (sessionId) => {
    expect(SessionIdInputSchema.safeParse({ sessionId }).success).toBe(false);
  });

  it('keeps a session ID with a slash in its path segment', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValue({ status: 200, data: '' });

    await run('terminateSession', ctx, { sessionId: '../a/b' });
    expect(sent(request).url).toBe(`${BASE}/LiveSessions/..%2Fa%2Fb/Terminate`);
  });
});
