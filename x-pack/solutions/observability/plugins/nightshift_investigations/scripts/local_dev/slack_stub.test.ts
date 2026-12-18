/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { connectSlackStub, disconnectSlackStub, isSlackStubUrl } from './slack_stub';
import type { JsonRequest } from './http_client';

const PREFIX = '/internal/elastic_apps/slack';
const log = { success: jest.fn(), info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;

const createKibana = (responses: Record<string, unknown[]>) => {
  const calls: Array<{ path: string; body?: unknown }> = [];
  const kibana = (async (path: string, options?: { body?: unknown }) => {
    calls.push({ path, body: options?.body });
    const queue = responses[path] ?? [{}];
    return queue.length > 1 ? queue.shift() : queue[0];
  }) as JsonRequest;
  return { kibana, calls };
};

const mockStubFetch = (callbackLocation: string) =>
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: callbackLocation } })
    )
    .mockResolvedValue(new Response(null, { status: 302 }));

describe('isSlackStubUrl', () => {
  it('accepts the stub of the Relay dev container, on either loopback name', () => {
    expect(isSlackStubUrl('http://127.0.0.1:3100/oauth/v2/authorize?state=1')).toBe(true);
    expect(isSlackStubUrl('http://localhost:3100/oauth/v2/authorize')).toBe(true);
  });

  it('never approves a real Slack app or another local service', () => {
    expect(isSlackStubUrl('https://slack.com/oauth/v2/authorize')).toBe(false);
    expect(isSlackStubUrl('http://localhost:3000/oauth/v2/authorize')).toBe(false);
    expect(isSlackStubUrl('http://localhost.evil.example:3100/')).toBe(false);
    expect(isSlackStubUrl('not a url')).toBe(false);
  });
});

describe('connectSlackStub', () => {
  afterEach(() => jest.restoreAllMocks());

  it('connects the stub workspace, confirms it and binds #general', async () => {
    mockStubFetch('http://localhost:3000/slack/oauth/callback?code=1');
    const { kibana, calls } = createKibana({
      [`${PREFIX}/status`]: [
        { available: true, status: 'disconnected' },
        { available: true, status: 'pending_confirmation', workspace: { tenantKey: 'T0STUB' } },
      ],
      [`${PREFIX}/connect`]: [{ authorizeUrl: 'http://localhost:3100/oauth/v2/authorize' }],
      [`${PREFIX}/bindings`]: [{ bindings: [] }],
      [`${PREFIX}/available_channels`]: [{ channels: [{ channel: 'C1', displayName: 'general' }] }],
    });

    await connectSlackStub(kibana, log, { freshRelay: false });

    expect(calls.find(({ path }) => path === `${PREFIX}/confirm`)?.body).toEqual({
      tenantKey: 'T0STUB',
    });
    expect(calls.map(({ path }) => path)).toContain(`${PREFIX}/bindings/C1/bind`);
  });

  it('does not follow a redirect that leaves the Relay', async () => {
    mockStubFetch('http://169.254.169.254/latest');
    const { kibana } = createKibana({
      [`${PREFIX}/status`]: [{ available: true, status: 'disconnected' }],
      [`${PREFIX}/connect`]: [{ authorizeUrl: 'http://localhost:3100/oauth/v2/authorize' }],
    });

    await expect(connectSlackStub(kibana, log, { freshRelay: false })).rejects.toThrow(
      'not to the Relay'
    );
  });
});

describe('disconnectSlackStub', () => {
  it('leaves a workspace other than the stub alone', async () => {
    const { kibana, calls } = createKibana({
      [`${PREFIX}/status`]: [
        { available: true, status: 'connected', workspace: { tenantKey: 'T123REAL' } },
      ],
    });

    expect(await disconnectSlackStub(kibana)).toBe(false);
    expect(calls.map(({ path }) => path)).not.toContain(`${PREFIX}/disconnect`);
  });
});
