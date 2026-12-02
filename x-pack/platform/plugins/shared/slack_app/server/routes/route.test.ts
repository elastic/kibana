/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RelayRequestError } from '@kbn/actions-plugin/server';
import { SLACK_APP_API_PRIVILEGES } from '@kbn/slack-app-common';
import { SlackAppService } from '../lib/service';
import { slackAppRouteRepository } from './route';

jest.mock('../lib/service');

const { read, manage, configure } = SLACK_APP_API_PRIVILEGES;

describe('Slack app route privileges', () => {
  it.each([
    'POST /internal/slack_app/connect',
    'POST /internal/slack_app/confirm',
    'POST /internal/slack_app/disconnect',
    'GET /internal/slack_app/available_channels',
    'POST /internal/slack_app/bindings/{channelId}/bind',
    'POST /internal/slack_app/bindings/{channelId}/unbind',
  ] as const)('%s requires manage and configure', (endpoint) => {
    expect(slackAppRouteRepository[endpoint].security.authz).toEqual({
      requiredPrivileges: [manage, configure],
    });
  });

  it('GET /internal/slack_app/bindings requires read only', () => {
    expect(slackAppRouteRepository['GET /internal/slack_app/bindings'].security.authz).toEqual({
      requiredPrivileges: [read],
    });
  });

  it('GET /internal/slack_app/status requires read and checks manage and configure', () => {
    expect(slackAppRouteRepository['GET /internal/slack_app/status'].security.authz).toEqual({
      requiredPrivileges: [read],
      extendedPrivileges: [manage, configure],
    });
  });
});

describe('Slack app disconnect route body', () => {
  const { body } = slackAppRouteRepository['POST /internal/slack_app/disconnect'].params.shape;

  it.each([null, undefined, {}, { tenantKey: 'T0123ABC' }])('accepts %p', (value) => {
    expect(body.safeParse(value).success).toBe(true);
  });
});

describe('Slack app available channels route', () => {
  const route = slackAppRouteRepository['GET /internal/slack_app/available_channels'];
  const callHandler = () =>
    route.handler({ request: {}, server: {} } as unknown as Parameters<typeof route.handler>[0]);

  it('keeps a Relay throttle a 429 instead of a 502', async () => {
    jest
      .mocked(SlackAppService.prototype.listAvailableChannels)
      .mockRejectedValue(new RelayRequestError('/channels', 429, 'Slack is busy'));

    await expect(callHandler()).rejects.toMatchObject({ output: { statusCode: 429 } });
  });
});

describe('Slack app writes outside the default space', () => {
  const route = slackAppRouteRepository['POST /internal/slack_app/bindings/{channelId}/bind'];
  const callHandler = (spaceId: string) =>
    route.handler({
      request: { spaceId },
      server: {},
      params: { path: { channelId: 'C0123' } },
    } as unknown as Parameters<typeof route.handler>[0]);

  it('refuses them before reaching the service', async () => {
    await expect(callHandler('other')).rejects.toMatchObject({ output: { statusCode: 400 } });
    expect(SlackAppService.prototype.bindChannel).not.toHaveBeenCalled();
  });

  it('allows them in the default space', async () => {
    jest.mocked(SlackAppService.prototype.bindChannel).mockResolvedValue();
    await expect(callHandler('default')).resolves.toEqual({ status: 'bound' });
  });
});
