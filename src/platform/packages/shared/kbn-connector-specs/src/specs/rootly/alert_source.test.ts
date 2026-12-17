/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios, { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { Rootly } from './rootly';
import { ROOTLY_KIBANA_ALERT_SOURCE_URL } from './alert_source';
import { RootlySendAlertEventInputSchema } from './types';

const SECRET = 'source-secret';

const createContext = (secrets: Record<string, unknown>) => {
  const client = { get: jest.fn(), post: jest.fn(), put: jest.fn() };
  const ctx = {
    client,
    config: {},
    secrets,
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, client };
};

// As the executor builds them: the auth discriminator is in `secrets`, not `config`.
const alertSourceSecrets = { authType: 'api_key_header', Authorization: SECRET };
const apiKeySecrets = { authType: 'bearer', token: 'api-key' };

const axiosError = (status: number, data: unknown = {}, headers: Record<string, string> = {}) =>
  new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', undefined, {}, {
    status,
    statusText: '',
    headers,
    config: { headers: new AxiosHeaders() },
    data,
  } as AxiosResponse);

const sendAlertEvent = Rootly.actions.sendAlertEvent;
const parse = (input: unknown) => RootlySendAlertEventInputSchema.parse(input);

describe('Rootly Kibana alert source', () => {
  it('is a workflow-only action that can close alerts', () => {
    expect(sendAlertEvent.isTool).toBe(false);
    expect(sendAlertEvent.scope).toBe('destroy');
  });

  describe('sendAlertEvent', () => {
    it('sends a trigger to the alert source with the secret as a Bearer token', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({ status: 200, headers: {}, data: '' });

      const result = await sendAlertEvent.handler(
        ctx,
        parse({
          dedupKey: 'alert-uuid-1',
          title: 'High error rate on checkout',
          description: 'Error rate above 5% for 5 minutes',
          url: 'https://kibana.example.com/app/observability/alerts/alert-1',
          urgency: 'High',
          labels: { service: 'checkout' },
          kibana: {
            ruleId: 'rule-1',
            ruleName: 'Checkout error rate',
            alertId: 'alert-1',
            spaceId: 'default',
          },
        })
      );

      expect(client.post).toHaveBeenCalledWith(
        ROOTLY_KIBANA_ALERT_SOURCE_URL,
        {
          event: 'trigger',
          dedup_key: 'alert-uuid-1',
          title: 'High error rate on checkout',
          description: 'Error rate above 5% for 5 minutes',
          url: 'https://kibana.example.com/app/observability/alerts/alert-1',
          urgency: 'High',
          labels: { service: 'checkout' },
          kibana: {
            rule_id: 'rule-1',
            rule_name: 'Checkout error rate',
            alert_id: 'alert-1',
            space: 'default',
          },
        },
        {
          headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
          maxRedirects: 0,
        }
      );
      expect(result).toEqual({ status: 200, event: 'trigger', dedupKey: 'alert-uuid-1' });
    });

    it('sends a resolve with only the event and the dedup key', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({ status: 200, headers: {}, data: '' });

      await sendAlertEvent.handler(ctx, parse({ event: 'resolve', dedupKey: 'alert-uuid-1' }));

      expect(client.post.mock.calls[0][1]).toEqual({ event: 'resolve', dedup_key: 'alert-uuid-1' });
    });

    it('leaves out a kibana block with no fields set', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({ status: 200, headers: {}, data: '' });

      await sendAlertEvent.handler(ctx, parse({ dedupKey: 'k', kibana: {} }));

      expect(client.post.mock.calls[0][1]).toEqual({ event: 'trigger', dedup_key: 'k' });
    });

    it('overrides the raw-secret default header of the api_key_header auth type', async () => {
      const seen: Array<string | undefined> = [];
      const client = axios.create({
        headers: { Authorization: SECRET },
        adapter: async (config) => {
          seen.push(String(config.headers.get('Authorization')));
          return { status: 200, statusText: 'OK', headers: {}, config, data: '' };
        },
      });
      const { ctx } = createContext(alertSourceSecrets);

      await sendAlertEvent.handler(
        { ...ctx, client } as unknown as ActionContext,
        parse({ dedupKey: 'k' })
      );

      expect(seen).toEqual([`Bearer ${SECRET}`]);
    });

    it('leaves out an empty url, which a rule without a link produces', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({ status: 200, headers: {}, data: '' });

      await sendAlertEvent.handler(ctx, parse({ dedupKey: 'k', url: '' }));

      expect(client.post.mock.calls[0][1]).not.toHaveProperty('url');
    });

    it.each([`Bearer ${SECRET}`, `bearer ${SECRET}`, `Bearer   ${SECRET}`, `  ${SECRET}  `])(
      'sends "%s" in the exact form Rootly parses',
      async (entered) => {
        const { ctx, client } = createContext({ ...alertSourceSecrets, Authorization: entered });
        client.post.mockResolvedValue({ status: 200, headers: {}, data: '' });

        await sendAlertEvent.handler(ctx, parse({ dedupKey: 'k' }));

        expect(client.post.mock.calls[0][2].headers.Authorization).toBe(`Bearer ${SECRET}`);
      }
    );

    it('pages a notification target through the encoded notify path', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({ status: 200, headers: {}, data: '' });

      await sendAlertEvent.handler(
        ctx,
        parse({
          dedupKey: 'k',
          notificationTarget: { type: 'Service', id: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b' },
        })
      );

      expect(client.post.mock.calls[0][0]).toBe(
        `${ROOTLY_KIBANA_ALERT_SOURCE_URL}/notify/Service/3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b`
      );
    });

    it('fails on a redirect instead of following it, naming its Location', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockRejectedValue(
        axiosError(302, undefined, { location: 'https://login.example.com/' })
      );

      await expect(sendAlertEvent.handler(ctx, parse({ dedupKey: 'k' }))).rejects.toThrow(
        'Rootly sendAlertEvent failed: Request failed with status code 302 (redirected to https://login.example.com/)'
      );
      const config = client.post.mock.calls[0][2];
      expect(config.maxRedirects).toBe(0);
      expect(config).not.toHaveProperty('validateStatus');
    });

    it("appends Rootly's own error, so a plan limit is not read as a bad secret", async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockRejectedValue(
        axiosError(401, {
          error: 'Validation failed: Alerts limit reached',
          error_code: 'plan_limitation',
        })
      );

      await expect(sendAlertEvent.handler(ctx, parse({ dedupKey: 'k' }))).rejects.toThrow(
        'Request failed with status code 401: Validation failed: Alerts limit reached plan_limitation'
      );
    });

    it("appends Rootly's JSON:API error title, so a 400 shows its reason", async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockRejectedValue(
        axiosError(400, {
          errors: [{ title: 'Kibana alert sources are not enabled for this team', status: '400' }],
        })
      );

      await expect(sendAlertEvent.handler(ctx, parse({ dedupKey: 'k' }))).rejects.toThrow(
        'Request failed with status code 400: Kibana alert sources are not enabled for this team'
      );
    });

    it('keeps the axios error, with the action name prepended', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      const error = axiosError(401);
      client.post.mockRejectedValue(error);

      await expect(sendAlertEvent.handler(ctx, parse({ dedupKey: 'k' }))).rejects.toBe(error);
      expect(error.message).toBe(
        'Rootly sendAlertEvent failed: Request failed with status code 401'
      );
      expect(error.response?.status).toBe(401);
    });

    it('fails without a request on an API key connector', async () => {
      const { ctx, client } = createContext(apiKeySecrets);

      await expect(sendAlertEvent.handler(ctx, parse({ dedupKey: 'k' }))).rejects.toThrow(
        'needs a connector created with a Kibana alert source secret'
      );
      expect(client.post).not.toHaveBeenCalled();
    });
  });

  describe('sendAlertEvent input', () => {
    it('defaults the event to trigger', () => {
      expect(parse({ dedupKey: 'k' }).event).toBe('trigger');
    });

    it('rejects a missing, blank or over-long dedup key', () => {
      expect(() => parse({})).toThrow();
      expect(() => parse({ dedupKey: '   ' })).toThrow();
      expect(() => parse({ dedupKey: 'a'.repeat(256) })).toThrow();
    });

    it.each([
      ['an https URL', 'https://kibana.example.com/app/rules/abc', true],
      ['an http URL', 'http://kibana.example.com/app/rules/abc', true],
      ['a script URL', `${'java'}${'script'}:alert(1)`, false],
      ['a data: URL', 'data:text/html,<script>alert(1)</script>', false],
      ['a file: URL', 'file:///etc/passwd', false],
      ['an over-long URL', `https://kibana.example.com/${'a'.repeat(2048)}`, false],
    ])('url: %s', (_, url, accepted) => {
      expect(RootlySendAlertEventInputSchema.safeParse({ dedupKey: 'k', url }).success).toBe(
        accepted
      );
    });

    it.each([
      ['title', 501],
      ['description', 10001],
      ['urgency', 65],
    ])('rejects an over-long %s', (field, length) => {
      expect(() => parse({ dedupKey: 'k', [field]: 'a'.repeat(length) })).toThrow();
    });

    it.each(['ruleId', 'ruleName', 'alertId', 'spaceId'])(
      'rejects an over-long kibana.%s',
      (field) => {
        expect(() => parse({ dedupKey: 'k', kibana: { [field]: 'a'.repeat(256) } })).toThrow();
      }
    );

    it('rejects a label value that is not a string', () => {
      expect(() => parse({ dedupKey: 'k', labels: { service: 1 } })).toThrow();
      expect(() => parse({ dedupKey: 'k', labels: { service: 'a'.repeat(201) } })).toThrow();
    });

    it('rejects more than 50 labels', () => {
      const labels = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v']));
      expect(() => parse({ dedupKey: 'k', labels })).toThrow();
    });

    it.each([
      ['a UUID', '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', true],
      ['an integer user ID', '12345', true],
      ['a path separator', 'svc/../admin', false],
      ['an encoded separator', 'svc%2Fadmin', false],
      ['a query string', 'svc?x=1', false],
      ['an empty ID', '', false],
      ['an over-long ID', 'a'.repeat(65), false],
    ])('notification target ID: %s', (_, id, accepted) => {
      const result = RootlySendAlertEventInputSchema.safeParse({
        dedupKey: 'k',
        notificationTarget: { type: 'Service', id },
      });
      expect(result.success).toBe(accepted);
    });

    it.each([
      ['Service', true],
      ['Group', true],
      ['EscalationPolicy', true],
      ['User', true],
      ['Functionality', true],
      ['CatalogEntity', true],
      ['team', false],
      ['Integrations::SlackAccount::Channel', false],
    ])('notification target type %s', (type, accepted) => {
      const result = RootlySendAlertEventInputSchema.safeParse({
        dedupKey: 'k',
        notificationTarget: { type, id: 'abc' },
      });
      expect(result.success).toBe(accepted);
    });
  });

  describe('REST API actions', () => {
    it.each(Object.keys(Rootly.actions).filter((name) => name !== 'sendAlertEvent'))(
      '%s fails without a request on an alert source connector',
      async (name) => {
        const { ctx, client } = createContext(alertSourceSecrets);

        await expect(Rootly.actions[name].handler(ctx, {})).rejects.toThrow(
          `Rootly ${name} needs a connector created with a Rootly API key`
        );
        expect(client.get).not.toHaveBeenCalled();
        expect(client.post).not.toHaveBeenCalled();
        expect(client.put).not.toHaveBeenCalled();
      }
    );
  });

  describe('test handler', () => {
    const runTest = (ctx: ActionContext) => {
      if (!Rootly.test) throw new Error('Rootly has no test handler');
      return Rootly.test.handler(ctx);
    };

    it('checks the secret with an empty body that Rootly rejects with 400', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({
        status: 400,
        headers: {},
        data: { errors: [{ title: 'Missing dedup_key', status: '400' }] },
      });

      const result = await runTest(ctx);

      expect(client.post).toHaveBeenCalledWith(
        ROOTLY_KIBANA_ALERT_SOURCE_URL,
        {},
        expect.objectContaining({
          headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
          maxRedirects: 0,
        })
      );
      const { validateStatus } = client.post.mock.calls[0][2];
      expect(validateStatus(400)).toBe(true);
      expect(validateStatus(200)).toBe(false);
      expect(validateStatus(401)).toBe(false);
      expect(result.message).toContain('No alert was created');
      expect(client.get).not.toHaveBeenCalled();
    });

    it('fails without a hint when Rootly answers 200 to the empty body', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockRejectedValue(axiosError(200));

      const error = await runTest(ctx).catch((e) => e);

      expect(error.message).toContain('Rootly test failed');
      expect(error.message).not.toContain('not enabled');
      expect(error.message).not.toContain('matched no');
    });

    it('fails when Rootly matches no alert source to the secret', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockRejectedValue(axiosError(401, { error_code: 'webhook_credential_rejected' }));

      await expect(runTest(ctx)).rejects.toThrow(
        'Rootly test (Rootly matched no Kibana alert source to this secret) failed: Request failed with status code 401: webhook_credential_rejected'
      );
    });

    it('fails when Rootly finds no alert source for the secret, or it is not enabled', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockRejectedValue(axiosError(404));

      await expect(runTest(ctx)).rejects.toThrow('it is not enabled for this Rootly organization');
    });

    it("fails, with Rootly's reason, on a 400 that is not the missing dedup_key", async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({
        status: 400,
        headers: {},
        data: { errors: [{ title: 'Kibana alert sources are not enabled for this team' }] },
      });

      await expect(runTest(ctx)).rejects.toThrow(
        'Rootly test failed: the secret was recognized, but Rootly rejected the event for another reason: Kibana alert sources are not enabled for this team'
      );
    });

    it('fails on a 400 without an error body', async () => {
      const { ctx, client } = createContext(alertSourceSecrets);
      client.post.mockResolvedValue({ status: 400, headers: {}, data: '' });

      await expect(runTest(ctx)).rejects.toThrow('rejected the event for another reason');
    });

    it('still lists severities for an API key connector', async () => {
      const { ctx, client } = createContext(apiKeySecrets);
      client.get.mockResolvedValue({ data: { data: [] } });

      await runTest(ctx);

      expect(client.get).toHaveBeenCalledWith(
        'https://api.rootly.com/v1/severities',
        expect.anything()
      );
      expect(client.post).not.toHaveBeenCalled();
    });
  });
});
