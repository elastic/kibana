/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RelayRequestError } from '@kbn/actions-plugin/server';
import { SlackAppService } from './service';
import { createSlackRoutes } from './routes';

jest.mock('./service');

const read = 'read_solution';
const manage = 'manage_solution';
const configure = 'configure_solution';
const slackAppRouteRepository = createSlackRoutes({ read, manage, configure });

describe('Slack app route privileges', () => {
  it.each([
    'POST /internal/elastic_apps/slack/connect',
    'POST /internal/elastic_apps/slack/confirm',
    'POST /internal/elastic_apps/slack/disconnect',
    'GET /internal/elastic_apps/slack/available_channels',
    'POST /internal/elastic_apps/slack/bindings/{channelId}/bind',
    'POST /internal/elastic_apps/slack/bindings/{channelId}/unbind',
  ] as const)('%s requires manage and configure', (endpoint) => {
    expect(slackAppRouteRepository[endpoint].security.authz).toEqual({
      requiredPrivileges: [manage, configure],
    });
  });

  it('GET /internal/elastic_apps/slack/bindings requires read only', () => {
    expect(
      slackAppRouteRepository['GET /internal/elastic_apps/slack/bindings'].security.authz
    ).toEqual({
      requiredPrivileges: [read],
    });
  });

  it('GET /internal/elastic_apps/slack/status requires read and checks manage and configure', () => {
    expect(
      slackAppRouteRepository['GET /internal/elastic_apps/slack/status'].security.authz
    ).toEqual({
      requiredPrivileges: [read],
      extendedPrivileges: [manage, configure],
    });
  });
});

describe('Slack app disconnect route body', () => {
  const { body } =
    slackAppRouteRepository['POST /internal/elastic_apps/slack/disconnect'].params.shape;

  it.each([null, undefined, {}, { tenantKey: 'T0123ABC' }])('accepts %p', (value) => {
    expect(body.safeParse(value).success).toBe(true);
  });

  it('preserves cancellation intent and the workspace being rejected', () => {
    const rejection = { cancelPendingInstall: true, tenantKey: 'T0123ABC' };
    expect(body.parse(rejection)).toEqual(rejection);
    expect(body.safeParse({ cancelPendingInstall: 'true' }).success).toBe(false);
  });
});

describe('Slack app autojoin query', () => {
  it.each([
    ['GET /internal/elastic_apps/slack/available_channels'],
    ['POST /internal/elastic_apps/slack/bindings/{channelId}/bind'],
  ] as const)('%s parses the query', (endpoint) => {
    const { query } = slackAppRouteRepository[endpoint].params.shape;

    expect(query.safeParse({}).data).toEqual({ autojoin: false });
    expect(query.safeParse({ autojoin: 'true' }).data).toEqual({ autojoin: true });
    expect(query.safeParse({ autojoin: 'yes' }).success).toBe(false);
    expect(query.safeParse({ other: 'x' }).success).toBe(false);
  });
});

describe('Slack app available channels route', () => {
  const route = slackAppRouteRepository['GET /internal/elastic_apps/slack/available_channels'];
  const callHandler = () =>
    route.handler({
      request: {},
      server: {},
      params: { query: { autojoin: true } },
    } as unknown as Parameters<typeof route.handler>[0]);

  it('keeps a Relay throttle a 429 instead of a 502', async () => {
    jest
      .mocked(SlackAppService.prototype.listAvailableChannels)
      .mockRejectedValue(new RelayRequestError('/channels', 429, 'Slack is busy'));

    await expect(callHandler()).rejects.toMatchObject({ output: { statusCode: 429 } });
  });

  it('forwards the autojoin flag', async () => {
    jest
      .mocked(SlackAppService.prototype.listAvailableChannels)
      .mockResolvedValue({ channels: [], truncated: false });
    await callHandler();
    expect(SlackAppService.prototype.listAvailableChannels).toHaveBeenCalledWith(
      expect.anything(),
      { autojoin: true }
    );
  });
});

describe('Slack app writes outside the default space', () => {
  const route =
    slackAppRouteRepository['POST /internal/elastic_apps/slack/bindings/{channelId}/bind'];
  const callHandler = (spaceId: string) =>
    route.handler({
      request: { spaceId },
      server: {},
      params: { path: { channelId: 'C0123' }, query: { autojoin: false } },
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
