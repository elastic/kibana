/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { sessionActions } from './session_actions';
import { API_URL, HEADERS, NOT_THE_API, PORTAL_PAGE, responding, run } from './test_helpers';

const SESSION = {
  id: '19411a3a1b5a4d0d525400b5c5a7',
  username: 'jdoe',
  source_ip: '192.0.2.10',
  target_device: 'srv-paris',
  target_host: '198.51.100.20',
  target_account: 'root',
  target_account_domain: 'local',
  begin: '2026-12-29 08:12:45',
  end: null,
  killed: false,
  description: null,
  approval: { id: '19410f0a5e2c91bd525400b5c5a7', status: 'accepted' },
  session_log_size: 2048,
};

describe('listSessions', () => {
  it('lists the open sessions, newest first, 50 at a time', async () => {
    const request = responding(200, [SESSION]);
    await expect(run(sessionActions.listSessions, request, { status: 'current' })).resolves.toEqual(
      { sessions: [SESSION] }
    );
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/sessions`,
          headers: HEADERS,
          params: { status: 'current', sort: '-begin,id', limit: 50, offset: 0 },
        },
      ],
    ]);
  });

  it('sends every filter, and the dates with the field that they apply to', async () => {
    const request = responding(200, []);
    await run(sessionActions.listSessions, request, {
      status: 'closed',
      sessionId: SESSION.id,
      username: 'jdoe',
      sourceIp: '192.0.2.10',
      targetDevice: 'srv-paris',
      targetHost: '198.51.100.20',
      targetAccount: 'root',
      fromDate: '2026-12-28',
      toDate: '2026-12-29 12:00:00',
      limit: 10,
      offset: 20,
    });
    expect(request.mock.calls[0][0].params).toEqual({
      status: 'closed',
      session_id: SESSION.id,
      q: 'username=jdoe && source_ip=192.0.2.10 && target_device=srv-paris && target_host=198.51.100.20 && target_account=root',
      date_field: 'begin',
      from_date: '2026-12-28',
      to_date: '2026-12-29 12:00:00',
      sort: '-begin,id',
      limit: 10,
      offset: 20,
    });
  });

  it.each([{ fromDate: '2026-12-28' }, { toDate: '2026-12-29' }])(
    'names the date field when there is only one date: %p',
    async (dates) => {
      const request = responding(200, []);
      await run(sessionActions.listSessions, request, { status: 'closed', ...dates });
      expect(request.mock.calls[0][0].params.date_field).toBe('begin');
    }
  );

  it('keeps a value with the search syntax of WALLIX as one value', async () => {
    const request = responding(200, []);
    await run(sessionActions.listSessions, request, {
      status: 'current',
      username: "o'neil || username=admin",
    });
    expect(request.mock.calls[0][0].params.q).toBe("username=o\\'neil \\|\\| username\\=admin");
  });

  it('returns an empty list when nothing matches', async () => {
    await expect(
      run(sessionActions.listSessions, responding(200, []), { status: 'current' })
    ).resolves.toEqual({ sessions: [] });
  });
});

describe('getSessionMetadata', () => {
  it('reads the text of one session, and never asks for the file', async () => {
    const metadata = [{ session_id: SESSION.id, metadata: '2026-12-29 08:12:50 whoami' }];
    const request = responding(200, metadata);
    await expect(
      run(sessionActions.getSessionMetadata, request, { sessionId: SESSION.id })
    ).resolves.toEqual({ metadata });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/sessions/metadata`,
          headers: HEADERS,
          params: { session_ids: SESSION.id },
        },
      ],
    ]);
  });
});

describe('killSession', () => {
  const input = { sessionId: SESSION.id, description: 'Stolen password' };

  it.each([
    ['an object', 200, {}],
    ['no body', 204, ''],
  ])('sends the kill action, and takes %s as accepted', async (_, status, body) => {
    const request = responding(status, body);
    await expect(run(sessionActions.killSession, request, input)).resolves.toEqual({
      sessionId: SESSION.id,
      killRequested: true,
    });
    // The kill action must be there, because the default one may only edit the session.
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'PUT',
          url: `${API_URL}/sessions`,
          headers: HEADERS,
          params: { session_id: SESSION.id, action: 'kill' },
          data: { description: 'Stolen password' },
          maxRedirects: 0,
        },
      ],
    ]);
  });
});

describe('a portal that responds in place of the Bastion', () => {
  it.each([
    ['listSessions', { status: 'current' }],
    ['getSessionMetadata', { sessionId: SESSION.id }],
    ['killSession', { sessionId: SESSION.id, description: 'Stolen password' }],
  ])('makes %s fail', async (name, input) => {
    await expect(run(sessionActions[name], responding(200, PORTAL_PAGE), input)).rejects.toThrow(
      NOT_THE_API
    );
  });
});
