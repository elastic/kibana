/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, SessionCache } from '../../connector_spec';

export const ORIGIN = 'https://crowdsec.example.com:8080';
export const TOKEN = 'TOKEN123';

/** The answers below come from CrowdSec 1.8.3. The token is replaced. */
export const LOGIN = { code: 200, expire: '2026-12-27T21:57:18Z', token: TOKEN };

/** An alert of a scenario, with one of its events. */
export const DETECTION = {
  capacity: 5,
  created_at: '2026-12-27T20:48:24Z',
  decisions: [
    {
      duration: '3h59m59s',
      id: 43,
      origin: 'crowdsec',
      scenario: 'crowdsecurity/ssh-bf',
      scope: 'Ip',
      simulated: false,
      type: 'ban',
      value: '10.5.0.1',
    },
  ],
  events: [
    {
      meta: [
        { key: 'source_ip', value: '10.5.0.1' },
        { key: 'log_type', value: 'ssh_failed-auth' },
        { key: 'target_user', value: 'root' },
      ],
      timestamp: '2026-12-27 20:47:24 +0000 UTC',
    },
  ],
  events_count: 6,
  id: 43,
  labels: null,
  leakspeed: '10s',
  machine_id: 'kibana',
  message: 'Ip 10.5.0.1 performed crowdsecurity/ssh-bf (6 events over 1s)',
  remediation: true,
  scenario: 'crowdsecurity/ssh-bf',
  scenario_hash: 'abc',
  scenario_version: '0.3',
  simulated: false,
  source: {
    as_name: 'TEST',
    as_number: '64500',
    cn: 'FR',
    ip: '10.5.0.1',
    scope: 'Ip',
    value: '10.5.0.1',
  },
  start_at: '2026-12-27T20:47:24Z',
  stop_at: '2026-12-27T20:48:24Z',
  uuid: 'ffa9fec3-6655-4605-8ec1-395322f82d95',
};

/** An active block on a range, read with `with_decisions=false`. */
export const RANGE_BLOCK = {
  capacity: 0,
  created_at: '2026-12-27T20:57:18Z',
  decisions: null,
  events: null,
  events_count: 1,
  id: 56,
  labels: null,
  leakspeed: '0',
  machine_id: 'kibana',
  message: 'manual test',
  scenario: 'manual test',
  scenario_hash: '',
  scenario_version: '',
  simulated: false,
  source: { scope: 'Range', value: '198.18.0.0/15' },
  start_at: '2026-12-27T20:57:18Z',
  stop_at: '2026-12-27T20:57:18Z',
  uuid: 'fd87dc44-da70-458f-9f79-31fbf366ed59',
};

/** An axios-shaped rejection, as a handler receives it. */
export const httpError = (status: number, data?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

export const mockClient = {
  defaults: {} as { auth?: { username: string; password: string } },
  post: jest.fn(),
  request: jest.fn(),
};

export const mockCtx = (sessionCache?: SessionCache): ActionContext =>
  ({
    client: mockClient,
    config: { url: ORIGIN },
    secrets: { authType: 'basic_with_tls', username: 'kibana', password: 'secret' },
    sessionCache,
  }) as unknown as ActionContext;

beforeEach(() => {
  jest.resetAllMocks();
  mockClient.defaults.auth = { username: 'kibana', password: 'secret' };
  mockClient.post.mockResolvedValue({ status: 200, data: LOGIN });
});
