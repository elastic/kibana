/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { SSLSettings } from '@kbn/actions-utils';
import type { SystemIdentity } from '@kbn/security-plugin-types-server';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { request } from '../axios_utils';
import { RelayClient } from './relay_client';
import { RelayRequestError } from './relay_error';

jest.mock('../axios_utils');

const requestMock = jest.mocked(request);
const logger = {} as Logger;
const relaySSLSettings: SSLSettings = {
  verificationMode: 'full',
  cert: Buffer.from('certificate'),
  key: Buffer.from('key'),
};
const configurationUtilities = {
  getRelaySSLSettings: jest.fn().mockReturnValue(relaySSLSettings),
} as unknown as ActionsConfigurationUtilities;

const systemIdentity: jest.Mocked<SystemIdentity> = {
  createEphemeralToken: jest.fn(),
};

const createClient = ({
  useSystemIdentity = true,
  getSystemIdentity = () => systemIdentity,
}: { useSystemIdentity?: boolean; getSystemIdentity?: () => SystemIdentity | undefined } = {}) =>
  new RelayClient({
    baseUrl: 'https://relay.test',
    configurationUtilities,
    logger,
    useSystemIdentity,
    getSystemIdentity,
  });

describe('RelayClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    systemIdentity.createEphemeralToken.mockResolvedValue('essu_kibana-token');
  });

  describe('authentication', () => {
    it('mints a fresh system identity token for every request and sends it as a bearer', async () => {
      requestMock.mockResolvedValue({ status: 200, data: {} } as never);
      systemIdentity.createEphemeralToken
        .mockResolvedValueOnce('essu_first')
        .mockResolvedValueOnce('essu_second');

      const client = createClient();
      await client.bind('tenant-1', 'C123');
      await client.unbindChannel('tenant-1', 'C123');

      expect(systemIdentity.createEphemeralToken).toHaveBeenCalledTimes(2);
      expect(requestMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer essu_first' },
        })
      );
      expect(requestMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer essu_second' },
        })
      );
    });

    it('authenticates callbacks the same way as control-plane calls', async () => {
      requestMock.mockResolvedValue({ status: 202, data: {} } as never);

      await createClient().postCallback(
        'https://relay.test/v1/events',
        { execution_id: 'exec-1' },
        new AbortController().signal
      );

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/events',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer essu_kibana-token',
          },
        })
      );
    });

    it("mints the token under the caller's abort signal", async () => {
      requestMock.mockResolvedValue({ status: 202, data: {} } as never);
      const controller = new AbortController();

      await createClient().postCallback(
        'https://relay.test/v1/events',
        { execution_id: 'exec-1' },
        controller.signal
      );

      expect(systemIdentity.createEphemeralToken).toHaveBeenCalledWith(controller.signal);
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({ signal: controller.signal })
      );
    });

    it('resolves the system identity per request so a security plugin that starts after construction is picked up', async () => {
      requestMock.mockResolvedValue({ status: 200, data: {} } as never);
      const security: { systemIdentity?: SystemIdentity } = {};
      const client = createClient({ getSystemIdentity: () => security.systemIdentity });

      security.systemIdentity = systemIdentity;
      await client.bind('tenant-1', 'C123');
      expect(requestMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer essu_kibana-token',
          },
        })
      );
    });

    it('fails closed when `relay.uiam.enabled` is on but there is no system identity', async () => {
      await expect(
        createClient({ getSystemIdentity: () => undefined }).bind('tenant-1', 'C123')
      ).rejects.toThrow(
        '`xpack.actions.relay.uiam.enabled` is set but this Kibana has no UIAM system identity'
      );
      expect(requestMock).not.toHaveBeenCalled();
    });

    it('sends no bearer and never consults the identity when `relay.uiam.enabled` is off', async () => {
      requestMock.mockResolvedValue({ status: 200, data: {} } as never);

      await createClient({ useSystemIdentity: false }).bind('tenant-1', 'C123');

      expect(systemIdentity.createEphemeralToken).not.toHaveBeenCalled();
      const [{ headers }] = requestMock.mock.calls[0];
      expect(headers).toEqual({ 'Content-Type': 'application/json' });
      expect(headers).not.toHaveProperty('Authorization');
    });

    it('fails closed: a mint failure rejects before anything is sent', async () => {
      const failure = new Error('UIAM unavailable');
      systemIdentity.createEphemeralToken.mockRejectedValue(failure);

      await expect(
        createClient().trigger({ tenantKey: 'tenant-1', channel: 'C123', message: 'hi' })
      ).rejects.toBe(failure);
      expect(requestMock).not.toHaveBeenCalled();
    });
  });

  it('posts an API-key install unchanged when Relay UIAM is off', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      data: { authorize_url: 'https://slack/oauth', claim_id: 'claim-1' },
    } as never);

    const body = {
      kibana_api_key: 'api-key',
      kibana_url: 'https://kibana.test',
      kibana_version: '9.2.0',
      license_info: 'platinum',
      created_by_user_key: 'admin',
    };
    await expect(createClient({ useSystemIdentity: false }).startInstall(body)).resolves.toEqual({
      authorize_url: 'https://slack/oauth',
      claim_id: 'claim-1',
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://relay.test/v1/slack/install',
        method: 'post',
        data: body,
        configurationUtilities,
        sslOverrides: relaySSLSettings,
        maxRedirects: 0,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    expect(requestMock.mock.calls[0][0].data).not.toHaveProperty('uiam_service_account_id');
    expect(systemIdentity.createEphemeralToken).not.toHaveBeenCalled();
  });

  it('posts a service-account install with only the id when Relay UIAM is on', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      data: { authorize_url: 'https://slack/oauth', claim_id: 'claim-1' },
    } as never);

    await expect(
      createClient().startInstall({
        uiam_service_account_id: 'sa-1',
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      })
    ).resolves.toEqual({
      authorize_url: 'https://slack/oauth',
      claim_id: 'claim-1',
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://relay.test/v1/slack/install',
        data: {
          uiam_service_account_id: 'sa-1',
          kibana_url: 'https://kibana.test',
          kibana_version: '9.2.0',
          license_info: 'platinum',
        },
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer essu_kibana-token',
        },
      })
    );
    expect(requestMock.mock.calls[0][0].data).not.toHaveProperty('kibana_api_key');
    expect(JSON.stringify(requestMock.mock.calls[0][0].data)).not.toContain('essu_');
  });

  it.each([
    {
      label: 'both credentials',
      useSystemIdentity: true,
      body: {
        kibana_api_key: 'api-key-secret',
        uiam_service_account_id: 'sa-1',
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      },
    },
    {
      label: 'an API key while UIAM is on',
      useSystemIdentity: true,
      body: {
        kibana_api_key: 'api-key-secret',
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      },
    },
    {
      label: 'a service-account id while UIAM is off',
      useSystemIdentity: false,
      body: {
        uiam_service_account_id: 'sa-1',
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      },
    },
  ])('refuses $label before sending', async ({ useSystemIdentity, body }) => {
    await expect(createClient({ useSystemIdentity }).startInstall(body as never)).rejects.toThrow(
      /exactly one|must send/
    );
    expect(requestMock).not.toHaveBeenCalled();
    expect(systemIdentity.createEphemeralToken).not.toHaveBeenCalled();
  });

  it('strips the install credential from a Relay failure', async () => {
    const apiKey = 'api-key-secret-value';
    requestMock.mockResolvedValue({
      status: 502,
      data: { message: `upstream rejected ${apiKey}` },
    } as never);

    await expect(
      createClient({ useSystemIdentity: false }).startInstall({
        kibana_api_key: apiKey,
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      })
    ).rejects.toThrow(/\[redacted\]/);

    try {
      await createClient({ useSystemIdentity: false }).startInstall({
        kibana_api_key: apiKey,
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      });
    } catch (error) {
      expect(String(error)).not.toContain(apiKey);
      expect(error).not.toHaveProperty('config');
    }
  });

  it('strips the service-account id from a transport failure', async () => {
    const serviceAccountId = 'sa-secret-id';
    const transportError = new Error(`connect ECONNREFUSED while sending ${serviceAccountId}`);
    (transportError as Error & { config?: unknown }).config = {
      data: { uiam_service_account_id: serviceAccountId },
    };
    requestMock.mockRejectedValue(transportError);

    try {
      await createClient().startInstall({
        uiam_service_account_id: serviceAccountId,
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
      });
      throw new Error('startInstall should have failed');
    } catch (error) {
      expect(error).not.toBe(transportError);
      expect(String(error)).not.toContain(serviceAccountId);
      expect(error).not.toHaveProperty('config');
      expect((error as Error).cause).toBeUndefined();
    }
  });

  it('maps claim responses', async () => {
    requestMock.mockResolvedValueOnce({ status: 202, data: {} } as never);
    await expect(createClient().fetchClaim('claim-1')).resolves.toEqual({ status: 'pending' });

    requestMock.mockResolvedValueOnce({ status: 200, data: { tenant_key: 'tenant-1' } } as never);
    await expect(createClient().fetchClaim('claim-1')).resolves.toEqual({
      status: 'complete',
      tenant_key: 'tenant-1',
    });
  });

  it('maps a complete claim with an absent tenant_key to undefined', async () => {
    requestMock.mockResolvedValueOnce({ status: 200, data: {} } as never);
    await expect(createClient().fetchClaim('claim-1')).resolves.toEqual({
      status: 'complete',
      tenant_key: undefined,
    });
  });

  it('returns the workspace name and URL from a complete claim', async () => {
    requestMock.mockResolvedValueOnce({
      status: 200,
      data: { tenant_key: 'T0123ABC', tenant_name: 'Acme', tenant_url: 'https://acme.slack.com/' },
    } as never);
    await expect(createClient().fetchClaim('claim-1')).resolves.toEqual({
      status: 'complete',
      tenant_key: 'T0123ABC',
      tenant_name: 'Acme',
      tenant_url: 'https://acme.slack.com/',
    });
  });

  it('drops non-string workspace name and URL from a complete claim', async () => {
    requestMock.mockResolvedValueOnce({
      status: 200,
      data: { tenant_key: 'T0123ABC', tenant_name: 42, tenant_url: null },
    } as never);
    await expect(createClient().fetchClaim('claim-1')).resolves.toEqual({
      status: 'complete',
      tenant_key: 'T0123ABC',
    });
  });

  it('cancelInstall posts the claim id to the cancel endpoint', async () => {
    requestMock.mockResolvedValue({ status: 200, data: { status: 'cancelled' } } as never);

    await createClient().cancelInstall('claim-1');

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://relay.test/v1/slack/install/cancel',
        method: 'post',
        data: { claim_id: 'claim-1' },
      })
    );
  });

  it('unbind posts the tenant key to the uninstall endpoint', async () => {
    requestMock.mockResolvedValue({ status: 200, data: {} } as never);

    await createClient().unbind('tenant-1');

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://relay.test/v1/slack/uninstall',
        method: 'post',
        data: { tenant_key: 'tenant-1' },
      })
    );
  });

  describe('listAvailableChannels', () => {
    it('GETs the available filter and maps channels, keeping truncated', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: {
          channels: [{ scope_id: 'C1', display_name: 'alerts', extra: 'dropped' }],
          truncated: true,
        },
      } as never);

      await expect(createClient().listAvailableChannels('team/A')).resolves.toEqual({
        channels: [{ scope_id: 'C1', display_name: 'alerts' }],
        truncated: true,
      });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team%2FA/channels?status=available',
          method: 'get',
        })
      );
    });

    it('requests autojoin and keeps can_autojoin and requires_join only when true', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: {
          channels: [
            { scope_id: 'C1', display_name: 'a', requires_join: true },
            { scope_id: 'C2', display_name: 'b', requires_join: false },
          ],
          can_autojoin: true,
        },
      } as never);

      await expect(
        createClient().listAvailableChannels('team-A', { autojoin: true })
      ).resolves.toEqual({
        channels: [
          { scope_id: 'C1', display_name: 'a', requires_join: true },
          { scope_id: 'C2', display_name: 'b' },
        ],
        truncated: false,
        can_autojoin: true,
      });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/channels?status=available&autojoin=true',
        })
      );
    });

    it('rejects a response without a channels array', async () => {
      requestMock.mockResolvedValue({ status: 200, data: {} } as never);

      await expect(createClient().listAvailableChannels('team-A')).rejects.toBeInstanceOf(
        RelayRequestError
      );
    });
  });

  describe('listBindings', () => {
    it('GETs a single page and maps SUB entries with their display snapshot, exposing next_cursor', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: {
          bindings: [
            {
              scope_type: 'SUB',
              scope_id: 'C123',
              display_name: 'general',
              visibility: 'public',
            },
            { scope_type: 'SUB', scope_id: 'C456' },
          ],
          next_cursor: 'cursor-2',
        },
      } as never);

      await expect(createClient().listBindings('team-A')).resolves.toEqual({
        bindings: [
          {
            scope_type: 'SUB',
            scope_id: 'C123',
            display_name: 'general',
            visibility: 'public',
          },
          {
            scope_type: 'SUB',
            scope_id: 'C456',
            display_name: undefined,
            visibility: undefined,
          },
        ],
        nextCursor: 'cursor-2',
      });

      expect(requestMock).toHaveBeenCalledTimes(1);
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/bindings?limit=200',
          method: 'get',
        })
      );
    });

    it('passes the caller-supplied cursor and limit through to the Relay', async () => {
      requestMock.mockResolvedValue({ status: 200, data: { bindings: [] } } as never);

      await createClient().listBindings('team-A', { cursor: 'cursor-1', limit: 10 });

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/bindings?limit=10&cursor=cursor-1',
        })
      );
    });

    it('encodes special characters in the tenantKey path segment', async () => {
      requestMock.mockResolvedValue({ status: 200, data: { bindings: [] } } as never);

      await createClient().listBindings('team/with spaces');

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team%2Fwith%20spaces/bindings?limit=200',
        })
      );
    });

    it('returns an empty page with no cursor when the response bindings field is missing', async () => {
      requestMock.mockResolvedValue({ status: 200, data: {} } as never);
      await expect(createClient().listBindings('team-A')).resolves.toEqual({
        bindings: [],
        nextCursor: undefined,
      });
    });
  });

  describe('readMessages', () => {
    const body = {
      channel: { id: 'C123', name: 'alerts' },
      order: 'newest_first',
      messages: [
        {
          ts: '1700000000.000200',
          thread_ts: '1700000000.000200',
          reply_count: 2,
          author: { id: 'U1', is_bot: false },
          text: 'checkout is down',
        },
        { ts: '1700000000.000100', author: { name: 'Elastic', is_bot: true }, text: 'alert' },
      ],
      truncated: true,
    };

    it('GETs the channel window and maps the snake_case body', async () => {
      requestMock.mockResolvedValue({ status: 200, data: body } as never);

      await expect(
        createClient().readMessages({
          tenantKey: 'team-A',
          channelId: 'C123',
          oldest: '1699990000',
          latest: '1700000000',
          limit: 50,
        })
      ).resolves.toEqual({
        channel: { id: 'C123', name: 'alerts' },
        messages: [
          {
            ts: '1700000000.000200',
            threadTs: '1700000000.000200',
            replyCount: 2,
            author: { id: 'U1', name: undefined, isBot: false },
            text: 'checkout is down',
          },
          {
            ts: '1700000000.000100',
            author: { id: undefined, name: 'Elastic', isBot: true },
            text: 'alert',
          },
        ],
        truncated: true,
      });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/channels/C123/messages?oldest=1699990000&latest=1700000000&limit=50',
          method: 'get',
        })
      );
    });

    it('rejects a body without messages', async () => {
      requestMock.mockResolvedValue({ status: 200, data: { channel: { id: 'C123' } } } as never);

      await expect(
        createClient().readMessages({ tenantKey: 'team-A', channelId: 'C123' })
      ).rejects.toThrow(/missing expected `channel` or `messages`/);
    });

    it('carries the reason and Retry-After of a refusal', async () => {
      requestMock.mockResolvedValue({
        status: 429,
        data: { reason: 'throttled', message: 'rate limited by slack' },
        headers: { 'retry-after': '17' },
      } as never);

      const error = await createClient()
        .readMessages({ tenantKey: 'team-A', channelId: 'C123' })
        .catch((e) => e);

      expect(error).toBeInstanceOf(RelayRequestError);
      expect(error).toMatchObject({ statusCode: 429, reason: 'throttled', retryAfterSeconds: 17 });
    });
  });

  describe('readThread', () => {
    it('GETs the thread path with the encoded ts', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: { channel: { id: 'C123', name: 'alerts' }, messages: [] },
      } as never);

      await expect(
        createClient().readThread({
          tenantKey: 'team-A',
          channelId: 'C123',
          threadTs: '1700000000.000100',
          oldest: '1700000001',
        })
      ).resolves.toEqual({
        channel: { id: 'C123', name: 'alerts' },
        messages: [],
        truncated: false,
      });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/channels/C123/threads/1700000000.000100?oldest=1700000001',
        })
      );
    });
  });

  describe('bind', () => {
    it('PUTs to the per-channel bind endpoint', async () => {
      requestMock.mockResolvedValue({ status: 200, data: { status: 'bound' } } as never);

      await createClient().bind('team-A', 'C123');

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/bindings/C123/bind',
          method: 'put',
        })
      );
    });

    it.each([
      [undefined, {}],
      [{ autojoin: false }, {}],
      [{ autojoin: true }, { autojoin: true }],
    ])('sends the body for options %p', async (options, body) => {
      requestMock.mockResolvedValue({ status: 200, data: { status: 'bound' } } as never);

      await createClient().bind('team-A', 'C123', options);

      expect(requestMock).toHaveBeenCalledWith(expect.objectContaining({ data: body }));
    });

    it('encodes special characters in tenantKey and channelId', async () => {
      requestMock.mockResolvedValue({ status: 200, data: { status: 'bound' } } as never);

      await createClient().bind('team/A', 'C 1');

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team%2FA/bindings/C%201/bind',
        })
      );
    });
  });

  describe('isChannelBound', () => {
    const channelUrl = 'https://relay.test/v1/slack/tenants/team-A/bindings/C123';

    it('GETs the per-channel binding endpoint and returns true', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: { scope_type: 'SUB', scope_id: 'C123' },
      } as never);

      await expect(createClient().isChannelBound('team-A', 'C123')).resolves.toBe(true);

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({ url: channelUrl, method: 'get' })
      );
    });

    it('returns false on a 404 with the not_bound reason', async () => {
      requestMock.mockResolvedValue({
        status: 404,
        data: { message: "This channel isn't connected.", reason: 'not_bound' },
      } as never);

      await expect(createClient().isChannelBound('team-A', 'C123')).resolves.toBe(false);
    });

    it('throws on a 404 without the not_bound reason', async () => {
      requestMock.mockResolvedValue({ status: 404, data: 'Not Found' } as never);

      await expect(createClient().isChannelBound('team-A', 'C123')).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('throws on a 403', async () => {
      requestMock.mockResolvedValue({
        status: 403,
        data: { message: 'not connected', reason: 'not_connected' },
      } as never);

      await expect(createClient().isChannelBound('team-A', 'C123')).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('encodes special characters in tenantKey and channelId', async () => {
      requestMock.mockResolvedValue({ status: 200, data: {} } as never);

      await createClient().isChannelBound('team/A', 'C 1');

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team%2FA/bindings/C%201',
        })
      );
    });
  });

  describe('unbindChannel', () => {
    it('DELETEs the per-channel unbind endpoint', async () => {
      requestMock.mockResolvedValue({ status: 200, data: { status: 'unbound' } } as never);

      await createClient().unbindChannel('team-A', 'C123');

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/bindings/C123/unbind',
          method: 'delete',
        })
      );
    });
  });

  describe('withRunContext', () => {
    const readBody = { channel: { id: 'C123', name: 'alerts' }, messages: [], truncated: false };

    const messagesUrl = 'https://relay.test/v1/slack/tenants/team-A/channels/C123/messages';

    it('sends the conversation id on every request, sends the execution id on reads and posts, and leaves the parent client unscoped', async () => {
      requestMock
        .mockResolvedValueOnce({ status: 200, data: readBody } as never)
        .mockResolvedValueOnce({
          status: 202,
          data: { ref: '1700000000.000100', channel: 'C123' },
        } as never)
        .mockResolvedValueOnce({ status: 200, data: readBody } as never);
      const client = createClient();
      const scoped = client.withRunContext({
        conversationId: 'conv-1',
        executionId: 'exec-1',
      });

      await scoped.readMessages({ tenantKey: 'team-A', channelId: 'C123', limit: 10 });
      await scoped.trigger({ tenantKey: 'team-A', channel: 'C123', message: 'hello' });
      await client.readMessages({ tenantKey: 'team-A', channelId: 'C123' });

      const [[read], [post], [unscoped]] = requestMock.mock.calls;
      expect(read.url).toBe(`${messagesUrl}?execution_id=exec-1&limit=10`);
      expect(read.headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: 'Bearer essu_kibana-token',
        'x-elastic-conversation-id': 'conv-1',
      });
      expect(post.headers).toHaveProperty('x-elastic-conversation-id', 'conv-1');
      expect(post.data).toEqual({
        tenant_key: 'team-A',
        channel: 'C123',
        message: 'hello',
        execution_id: 'exec-1',
      });
      expect(unscoped.url).toBe(messagesUrl);
      expect(unscoped.headers).not.toHaveProperty('x-elastic-conversation-id');
    });

    it('reads without an execution id when the run has none', async () => {
      requestMock.mockResolvedValueOnce({ status: 200, data: readBody } as never);

      await createClient()
        .withRunContext({ conversationId: 'conv-1' })
        .readMessages({ tenantKey: 'team-A', channelId: 'C123' });

      expect(requestMock.mock.calls[0][0].url).toBe(messagesUrl);
    });
  });

  describe('searchMessages', () => {
    it('POSTs the query with the run execution id and maps the snake_case matches', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: {
          matches: [
            {
              ts: '1700000000.000100',
              channel: { id: 'C9', name: 'incident-42' },
              author: { id: 'U1', name: 'ana', is_bot: false },
              text: 'rolled back checkout',
              permalink: 'https://example.slack.com/archives/C9/p1700000000000100',
            },
          ],
          next_cursor: 'next',
          truncated: false,
          budget: { upstream_calls_remaining: 39 },
        },
      } as never);

      await expect(
        createClient()
          .withRunContext({ conversationId: 'conv-1', executionId: 'exec-1' })
          .searchMessages({ tenantKey: 'team-A', query: 'rollback', limit: 5 })
      ).resolves.toEqual({
        matches: [
          {
            ts: '1700000000.000100',
            channel: { id: 'C9', name: 'incident-42' },
            author: { id: 'U1', name: 'ana', isBot: false },
            text: 'rolled back checkout',
            permalink: 'https://example.slack.com/archives/C9/p1700000000000100',
          },
        ],
        nextCursor: 'next',
        truncated: false,
      });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/tenants/team-A/search',
          method: 'post',
          data: { execution_id: 'exec-1', query: 'rollback', limit: 5 },
        })
      );
    });

    it('refuses a run without an execution id before calling the Relay', async () => {
      await expect(
        createClient()
          .withRunContext({ conversationId: 'conv-1' })
          .searchMessages({ tenantKey: 'team-A', query: 'rollback' })
      ).rejects.toMatchObject({
        statusCode: 403,
        reason: 'not_readable',
        relayMessage: expect.stringMatching(/getConversationHistory/),
      });
      expect(requestMock).not.toHaveBeenCalled();
    });
  });

  describe('trigger', () => {
    it('posts the snake_case outbound body with the Relay SSL overrides', async () => {
      requestMock.mockResolvedValue({
        status: 202,
        data: { ok: true, ref: '1700000000.000100', channel: 'C123' },
      } as never);

      await expect(
        createClient().trigger({
          tenantKey: 'team-A',
          channel: 'C123',
          message: 'hello',
        })
      ).resolves.toEqual({ ref: '1700000000.000100', channel: 'C123' });

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://relay.test/v1/slack/trigger',
          method: 'post',
          data: { tenant_key: 'team-A', channel: 'C123', message: 'hello' },
          sslOverrides: relaySSLSettings,
        })
      );
    });

    it.each([
      {
        label: 'returns the',
        origin: { type: 'slack', external_conversation_id: 'slack:team-A:C123:1700000000.000100' },
        expected: 'slack:team-A:C123:1700000000.000100',
      },
      { label: 'omits a missing', origin: undefined, expected: undefined },
      { label: 'omits an empty', origin: { external_conversation_id: '' }, expected: undefined },
    ])('$label conversation key from the Relay origin', async ({ origin, expected }) => {
      requestMock.mockResolvedValue({
        status: 202,
        data: { ref: '1700000000.000100', origin },
      } as never);

      const response = await createClient().trigger({
        tenantKey: 'team-A',
        channel: 'C123',
        message: 'hello',
      });

      expect(response.externalConversationId).toBe(expected);
    });

    it('includes thread_ts only when replying in a thread', async () => {
      requestMock.mockResolvedValue({
        status: 202,
        data: { ref: '1700000000.000200', tenant_key: 'team-A' },
      } as never);

      await createClient().trigger({
        tenantKey: 'team-A',
        channel: 'C123',
        message: 'in thread',
        threadTs: '1700000000.000100',
      });

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ thread_ts: '1700000000.000100' }),
        })
      );
    });

    it('sends blocks only when there are some', async () => {
      requestMock.mockResolvedValue({
        status: 202,
        data: { ref: '1700000000.000200', tenant_key: 'team-A' },
      } as never);
      const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'hi' } }];

      await createClient().trigger({ tenantKey: 'team-A', channel: 'C123', message: 'hi', blocks });
      await createClient().trigger({
        tenantKey: 'team-A',
        channel: 'C123',
        message: 'hi',
        blocks: [],
      });

      expect(requestMock.mock.calls[0][0]).toMatchObject({ data: { blocks } });
      expect((requestMock.mock.calls[1][0] as { data: object }).data).not.toHaveProperty('blocks');
    });

    it('sends message_ts and drops thread_ts when editing a posted message', async () => {
      requestMock.mockResolvedValue({
        status: 200,
        data: { ref: '1700000000.000200', tenant_key: 'team-A' },
      } as never);

      await createClient().trigger({
        tenantKey: 'team-A',
        channel: 'C123',
        message: 'edited',
        threadTs: '1700000000.000100',
        messageTs: '1700000000.000200',
      });

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            tenant_key: 'team-A',
            channel: 'C123',
            message: 'edited',
            message_ts: '1700000000.000200',
          },
        })
      );
    });

    it.each([403, 409, 429, 502])(
      'turns a %s into a RelayRequestError carrying the status',
      async (status) => {
        requestMock.mockResolvedValue({ status, data: { message: 'nope' } } as never);

        const error = await createClient()
          .trigger({ tenantKey: 'team-A', channel: 'C123', message: 'hello' })
          .then(() => undefined)
          .catch((cause) => cause);

        expect(error).toBeInstanceOf(RelayRequestError);
        expect(error).toMatchObject({ statusCode: status, relayMessage: 'nope' });
      }
    );

    it.each([
      { label: 'empty body', data: undefined },
      { label: 'empty object', data: {} },
      { label: 'empty ref', data: { ref: '' } },
      { label: 'missing ref', data: { channel: 'C123' } },
    ])('throws RelayRequestError when response body has $label', async ({ data }) => {
      requestMock.mockResolvedValue({ status: 202, data } as never);

      const error = await createClient()
        .trigger({ tenantKey: 'team-A', channel: 'C123', message: 'hello' })
        .then(() => undefined)
        .catch((cause) => cause);

      expect(error).toBeInstanceOf(RelayRequestError);
      expect(error).toMatchObject({
        relayMessage: 'Relay invalid response format missing expected `ref`',
      });
    });

    it("forwards a channel name and returns Relay's resolved channel id", async () => {
      requestMock.mockResolvedValue({
        status: 202,
        data: { ref: '1700000000.000500', channel: 'C0123456789' },
      } as never);

      await expect(
        createClient().trigger({
          tenantKey: 'team-A',
          channel: '#general',
          message: 'hello',
        })
      ).resolves.toEqual({
        ref: '1700000000.000500',
        channel: 'C0123456789',
      });

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { tenant_key: 'team-A', channel: '#general', message: 'hello' },
        })
      );
    });
  });

  it('preserves Relay errors', async () => {
    requestMock.mockResolvedValue({
      status: 400,
      data: { message: 'workspace already bound' },
    } as never);

    const error = await createClient()
      .fetchClaim('claim-1')
      .then(() => undefined)
      .catch((cause) => cause);

    expect(error).toBeInstanceOf(RelayRequestError);
    expect(error).toMatchObject({
      statusCode: 400,
      relayMessage: 'workspace already bound',
      isTerminal: true,
    });
  });

  it('recognizes the configured Relay origin independently of the path', () => {
    const client = createClient();

    expect(client.isRelayOrigin('https://relay.test/v1/events?token=abc')).toBe(true);
    expect(client.isRelayOrigin('https://relay.test/v1/other')).toBe(true);
    expect(client.isRelayOrigin('https://other.test/v1/events')).toBe(false);
    expect(client.isRelayOrigin('not-a-url')).toBe(false);
  });

  it('posts callbacks with the same SSL overrides', async () => {
    requestMock.mockResolvedValue({ status: 204, data: undefined } as never);
    const signal = new AbortController().signal;

    await expect(
      createClient().postCallback(
        'https://relay.test/relay-provided/callback?token=abc',
        { execution_id: 'execution-1' },
        signal
      )
    ).resolves.toEqual(expect.objectContaining({ status: 204 }));

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://relay.test/relay-provided/callback?token=abc',
        data: { execution_id: 'execution-1' },
        signal,
        sslOverrides: relaySSLSettings,
      })
    );
  });

  it('returns the callback response headers, joining repeated values', async () => {
    requestMock.mockResolvedValue({
      status: 429,
      data: undefined,
      headers: { 'retry-after': '17', 'x-relay': ['a', 'b'] },
    } as never);

    const { status, headers } = await createClient().postCallback(
      'https://relay.test/relay-provided/callback?token=abc',
      { execution_id: 'execution-1' },
      new AbortController().signal
    );

    expect(status).toBe(429);
    expect(headers.get('Retry-After')).toBe('17');
    expect(headers.get('x-relay')).toBe('a, b');
  });

  it('rejects callback URLs outside the configured Relay origin', async () => {
    await expect(
      createClient().postCallback(
        'https://other.test/v1/events?token=abc',
        { execution_id: 'execution-1' },
        new AbortController().signal
      )
    ).rejects.toThrow('Callback URL does not match the configured Relay origin');

    expect(requestMock).not.toHaveBeenCalled();
  });
});
