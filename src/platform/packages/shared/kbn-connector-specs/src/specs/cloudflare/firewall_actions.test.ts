/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Cloudflare } from './cloudflare';
import { accessRuleConfiguration } from './firewall_actions';

const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const ACCOUNT = '01a7362d577a6c3019a474fd6f485823';
const RULESET = '2f2feab2026849078ba485f918791bdc';
const RULE = '3a03d665bac047339bb530ecb439a90d';
const UNKNOWN_RULE = '9c1e3a4f5b6d7e8f9a0b1c2d3e4f5a6b';
const BASE = 'https://api.cloudflare.com/client/v4';

const client = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
const ctxWith = (config: Record<string, unknown> = { accountId: ACCOUNT, zoneId: ZONE }) =>
  ({ client, config, log: {} }) as unknown as ActionContext;
const run = (action: string, input: Record<string, unknown>, ctx = ctxWith()) => {
  const definition = Cloudflare.actions[action];
  return definition.handler(ctx, definition.input.parse(input));
};
const envelope = (result: unknown) => ({
  data: { success: true, errors: [], messages: [], result },
});
const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });

beforeEach(() => jest.resetAllMocks());

describe('Cloudflare IP access rules', () => {
  it('blockIp posts a block rule with the derived kind on the default zone', async () => {
    client.post.mockResolvedValue(envelope({ id: RULE, mode: 'block' }));
    const result = await run('blockIp', { scope: 'zone', target: '198.51.100.4', notes: 'case 7' });
    expect(client.post).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/firewall/access_rules/rules`, {
      mode: 'block',
      configuration: { target: 'ip', value: '198.51.100.4' },
      notes: 'case 7',
    });
    expect(result).toEqual(envelope({ id: RULE, mode: 'block' }).data);
  });

  it('challengeIp uses the account route and the given mode, without notes when none are given', async () => {
    client.post.mockResolvedValue(envelope({ id: RULE }));
    await run('challengeIp', { scope: 'account', target: 'as13335', mode: 'managed_challenge' });
    expect(client.post).toHaveBeenCalledWith(
      `${BASE}/accounts/${ACCOUNT}/firewall/access_rules/rules`,
      { mode: 'managed_challenge', configuration: { target: 'asn', value: 'AS13335' } }
    );
  });

  it('derives every target kind and normalises ASN and country values', () => {
    expect(accessRuleConfiguration('blockIp', '2001:db8::1')).toEqual({
      target: 'ip6',
      value: '2001:db8::1',
    });
    expect(accessRuleConfiguration('blockIp', '198.51.100.0/24')).toEqual({
      target: 'ip_range',
      value: '198.51.100.0/24',
    });
    expect(accessRuleConfiguration('blockIp', '2001:db8::/48')).toEqual({
      target: 'ip_range',
      value: '2001:db8::/48',
    });
    expect(accessRuleConfiguration('blockIp', '13335')).toEqual({
      target: 'asn',
      value: 'AS13335',
    });
    expect(accessRuleConfiguration('blockIp', 'cn')).toEqual({ target: 'country', value: 'CN' });
    expect(accessRuleConfiguration('blockIp', 'cn', 'country')).toEqual({
      target: 'country',
      value: 'CN',
    });
  });

  it('rejects a target that is no IP, CIDR, ASN or country before any request', async () => {
    await expect(run('blockIp', { scope: 'zone', target: 'evil.example.com' })).rejects.toThrow(
      'blockIp: target must be an IP address, a CIDR range, an ASN (AS13335) or a two-letter country code'
    );
    expect(client.post).not.toHaveBeenCalled();
  });

  it('fails a zone action before any request when no zone is given or configured', async () => {
    await expect(
      run('blockIp', { scope: 'zone', target: '198.51.100.4' }, ctxWith({ accountId: ACCOUNT }))
    ).rejects.toThrow('blockIp: zoneId is required (no default zone in the connection)');
    expect(client.post).not.toHaveBeenCalled();
  });

  it('listIpAccessRules sends the filters as Cloudflare query keys', async () => {
    client.get.mockResolvedValue(envelope([]));
    await run('listIpAccessRules', {
      scope: 'zone',
      zoneId: 'aaaabbbbccccddddeeeeffff00001111',
      target: '198.51.100.4',
      targetType: 'ip',
      mode: 'block',
      page: 2,
      perPage: 50,
    });
    expect(client.get).toHaveBeenCalledWith(
      `${BASE}/zones/aaaabbbbccccddddeeeeffff00001111/firewall/access_rules/rules`,
      {
        params: {
          'configuration.value': '198.51.100.4',
          'configuration.target': 'ip',
          mode: 'block',
          page: 2,
          per_page: 50,
        },
      }
    );
    // Cloudflare reads the dotted keys literally, so assert the serialized query too:
    // an encoded dot or a changed key order would reach the vendor as a different filter.
    const { params } = client.get.mock.calls[0][1];
    expect(new URLSearchParams(params as Record<string, string>).toString()).toBe(
      'configuration.value=198.51.100.4&configuration.target=ip&mode=block&page=2&per_page=50'
    );
  });

  it('deleteIpAccessRule sends cascade in the body on the zone route and no body on the account route', async () => {
    client.delete.mockResolvedValue(envelope({ id: RULE }));
    await run('deleteIpAccessRule', { scope: 'zone', ruleId: RULE, cascade: 'basic' });
    expect(client.delete).toHaveBeenLastCalledWith(
      `${BASE}/zones/${ZONE}/firewall/access_rules/rules/${RULE}`,
      { data: { cascade: 'basic' } }
    );
    await run('deleteIpAccessRule', { scope: 'account', ruleId: RULE });
    expect(client.delete).toHaveBeenLastCalledWith(
      `${BASE}/accounts/${ACCOUNT}/firewall/access_rules/rules/${RULE}`
    );
  });

  it('deleteIpAccessRule fails with not found when Cloudflare answers success with result null', async () => {
    client.delete.mockResolvedValue({
      data: { success: true, errors: null, messages: null, result: null },
    });
    await expect(run('deleteIpAccessRule', { scope: 'zone', ruleId: RULE })).rejects.toThrow(
      `deleteIpAccessRule: IP Access Rule ${RULE} not found`
    );
    await expect(run('deleteIpAccessRule', { scope: 'account', ruleId: RULE })).rejects.toThrow(
      `deleteIpAccessRule: IP Access Rule ${RULE} not found`
    );
  });

  it('rejects cascade with scope account and path-unsafe rule ids', () => {
    const { input } = Cloudflare.actions.deleteIpAccessRule;
    expect(
      input.safeParse({ scope: 'account', ruleId: RULE, cascade: 'basic' }).error?.issues[0].message
    ).toBe('deleteIpAccessRule: cascade is only allowed with scope zone');
    for (const ruleId of ['..', 'a/b', '%2e', '   ']) {
      expect(input.safeParse({ scope: 'zone', ruleId }).success).toBe(false);
    }
  });

  it('passes a vendor error through unchanged', async () => {
    const error = httpError(400);
    client.post.mockRejectedValue(error);
    await expect(run('blockIp', { scope: 'zone', target: '198.51.100.4' })).rejects.toBe(error);
    expect(client.post).toHaveBeenCalledTimes(1);
  });
});

describe('Cloudflare WAF custom rules', () => {
  const entrypoint = `${BASE}/zones/${ZONE}/rulesets/phases/http_request_firewall_custom/entrypoint`;
  const rule = { expression: '(ip.src eq 192.0.2.1)', action: 'block', description: 'case 7' };

  it('createFirewallRule posts the rule to the given ruleset and returns the id of the last rule', async () => {
    client.post.mockResolvedValue(
      envelope({
        id: RULESET,
        rules: [
          { id: 'old', ...rule },
          { id: RULE, ...rule, enabled: true },
        ],
      })
    );
    const result = (await run('createFirewallRule', {
      ...rule,
      rulesetId: RULESET,
    })) as { ruleId: string };
    expect(client.get).not.toHaveBeenCalled();
    expect(client.post).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/rulesets/${RULESET}/rules`, {
      ...rule,
      enabled: true,
    });
    expect(result.ruleId).toBe(RULE);
  });

  it('createFirewallRule without a rulesetId creates the custom ruleset with the rule', async () => {
    client.post.mockResolvedValue(envelope({ id: RULESET, rules: [{ id: RULE, ...rule }] }));
    await run('createFirewallRule', { ...rule, enabled: false });
    expect(client.get).not.toHaveBeenCalled();
    expect(client.post).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/rulesets`, {
      name: 'default',
      kind: 'zone',
      phase: 'http_request_firewall_custom',
      rules: [{ ...rule, enabled: false }],
    });
  });

  const fullRule = {
    id: RULE,
    version: '1',
    action: 'block',
    expression: '(ip.src eq 192.0.2.1)',
    description: 'case 7',
    enabled: true,
    last_updated: '2026-12-01T00:00:00Z',
    ref: RULE,
  };
  const compactRule = {
    id: RULE,
    description: 'case 7',
    action: 'block',
    enabled: true,
    expression: '(ip.src eq 192.0.2.1)',
    expressionTruncated: false,
    last_updated: '2026-12-01T00:00:00Z',
  };

  it('listFirewallRules returns the compact rules, or an empty rule list on 404', async () => {
    client.get.mockResolvedValueOnce(envelope({ id: RULESET, version: '3', rules: [fullRule] }));
    expect(await run('listFirewallRules', {})).toEqual({
      total: 1,
      result: { id: RULESET, rules: [compactRule] },
    });
    client.get.mockResolvedValueOnce(envelope({ id: RULESET, rules: [fullRule] }));
    const { result } = await run('listFirewallRules', {});
    expect(Object.keys(result.rules[0]).sort()).toEqual([
      'action',
      'description',
      'enabled',
      'expression',
      'expressionTruncated',
      'id',
      'last_updated',
    ]);
    client.get.mockRejectedValueOnce(httpError(404));
    expect(await run('listFirewallRules', {})).toEqual({
      total: 0,
      result: { id: null, rules: [] },
    });
    const error = httpError(500);
    client.get.mockRejectedValueOnce(error);
    await expect(run('listFirewallRules', {})).rejects.toBe(error);
  });

  it('listFirewallRules returns every rule, cuts long expressions and flags each', async () => {
    const long = `(ip.src in {${'192.0.2.1 '.repeat(40)}})`;
    const rules = [
      { ...fullRule, expression: long },
      { ...fullRule, id: 'b'.repeat(32) },
      { ...fullRule, id: 'c'.repeat(32) },
    ];
    client.get.mockResolvedValueOnce(envelope({ id: RULESET, rules }));
    const result = await run('listFirewallRules', {});
    expect(result).toMatchObject({ total: 3 });
    expect(result.result.rules.map((r: { id: string }) => r.id)).toEqual([
      RULE,
      'b'.repeat(32),
      'c'.repeat(32),
    ]);
    expect(result.result.rules[0].expression).toBe(long.slice(0, 256));
    expect(result.result.rules[0].expressionTruncated).toBe(true);
    expect(result.result.rules[1].expressionTruncated).toBe(false);
  });

  it('listFirewallRules with raw returns the full ruleset, or the empty envelope on 404', async () => {
    client.get.mockResolvedValueOnce(envelope({ id: RULESET, rules: [fullRule, fullRule] }));
    expect(await run('listFirewallRules', { raw: true })).toEqual(
      envelope({ id: RULESET, rules: [fullRule, fullRule] }).data
    );
    client.get.mockRejectedValueOnce(httpError(404));
    expect(await run('listFirewallRules', { raw: true })).toEqual({
      success: true,
      errors: [],
      messages: [],
      result: { rules: [] },
    });
  });

  it('updateFirewallRule sends the whole existing rule back with the given field changed', async () => {
    client.get.mockResolvedValue(
      envelope({
        id: RULESET,
        rules: [
          {
            id: RULE,
            version: '3',
            action: 'block',
            expression: '(ip.src eq 192.0.2.1)',
            description: 'case 7',
            enabled: true,
            ref: RULE,
            last_updated: '2024-01-01T05:20:00.12345Z',
          },
        ],
      })
    );
    client.patch.mockResolvedValue(envelope({ id: RULESET }));
    await run('updateFirewallRule', { ruleId: RULE, enabled: false });
    // The read is the merge source, not a ruleset lookup: Cloudflare replaces the whole rule, so the
    // fields the caller left out keep their values and the vendor's own id, version and last_updated
    // are not sent back.
    expect(client.get).toHaveBeenCalledWith(entrypoint);
    expect(client.patch).toHaveBeenCalledWith(
      `${BASE}/zones/${ZONE}/rulesets/${RULESET}/rules/${RULE}`,
      {
        action: 'block',
        expression: '(ip.src eq 192.0.2.1)',
        description: 'case 7',
        enabled: false,
        ref: RULE,
      }
    );
  });

  it('updateFirewallRule drops the parameters and the logging of a replaced skip action and refuses an unknown rule id', async () => {
    client.get.mockResolvedValue(
      envelope({
        id: RULESET,
        rules: [
          {
            id: RULE,
            action: 'skip',
            action_parameters: { ruleset: 'current' },
            // Cloudflare sets this on every skip rule, whether or not the caller asked for it.
            logging: { enabled: true },
            expression: '(ip.src eq 192.0.2.1)',
          },
        ],
      })
    );
    client.patch.mockResolvedValue(envelope({ id: RULESET }));
    await run('updateFirewallRule', { ruleId: RULE, action: 'log' });
    // Sending `logging` back with any action but skip is refused with 400 [20018], so a rule that
    // stops being a skip rule loses it along with the parameters of the action it had.
    expect(client.patch).toHaveBeenCalledWith(
      `${BASE}/zones/${ZONE}/rulesets/${RULESET}/rules/${RULE}`,
      { action: 'log', expression: '(ip.src eq 192.0.2.1)' }
    );
    await expect(
      run('updateFirewallRule', { ruleId: UNKNOWN_RULE, enabled: false })
    ).rejects.toThrow(
      `updateFirewallRule: rule ${UNKNOWN_RULE} not found in the zone's WAF custom rules`
    );
    expect(client.patch).toHaveBeenCalledTimes(1);
  });

  it('updateFirewallRule keeps the logging of a skip rule that stays a skip rule', async () => {
    client.get.mockResolvedValue(
      envelope({
        id: RULESET,
        rules: [
          {
            id: RULE,
            action: 'skip',
            action_parameters: { ruleset: 'current' },
            logging: { enabled: true },
            expression: '(ip.src eq 192.0.2.1)',
          },
        ],
      })
    );
    client.patch.mockResolvedValue(envelope({ id: RULESET }));
    await run('updateFirewallRule', { ruleId: RULE, description: 'still skipping' });
    expect(client.patch).toHaveBeenCalledWith(
      `${BASE}/zones/${ZONE}/rulesets/${RULESET}/rules/${RULE}`,
      {
        action: 'skip',
        action_parameters: { ruleset: 'current' },
        logging: { enabled: true },
        expression: '(ip.src eq 192.0.2.1)',
        description: 'still skipping',
      }
    );
  });

  it('updateFirewallRule fails when the zone has no custom ruleset', async () => {
    client.get.mockRejectedValue(httpError(404));
    await expect(run('updateFirewallRule', { ruleId: RULE, action: 'log' })).rejects.toThrow(
      'updateFirewallRule: the zone has no WAF custom rules (no custom ruleset found)'
    );
    expect(client.patch).not.toHaveBeenCalled();
  });

  it('deleteFirewallRule deletes the rule from the given ruleset in one call', async () => {
    client.delete.mockResolvedValue(envelope({ id: RULESET, rules: [] }));
    await run('deleteFirewallRule', { rulesetId: RULESET, ruleId: RULE });
    expect(client.get).not.toHaveBeenCalled();
    expect(client.delete).toHaveBeenCalledWith(
      `${BASE}/zones/${ZONE}/rulesets/${RULESET}/rules/${RULE}`
    );
  });

  it('validates skip parameters, an empty update and the rule id format', () => {
    const create = Cloudflare.actions.createFirewallRule.input;
    const update = Cloudflare.actions.updateFirewallRule.input;
    expect(create.safeParse({ ...rule, action: 'skip' }).error?.issues[0].message).toBe(
      'createFirewallRule: actionParameters is required when action is skip'
    );
    expect(
      create.safeParse({ ...rule, action: 'skip', actionParameters: { ruleset: 'current' } })
        .success
    ).toBe(true);
    expect(update.safeParse({ ruleId: RULE }).error?.issues[0].message).toBe(
      'updateFirewallRule: give at least one field to change'
    );
    expect(update.safeParse({ ruleId: RULE, action: 'skip' }).error?.issues[0].message).toBe(
      'updateFirewallRule: actionParameters is required when action is skip'
    );
    expect(update.safeParse({ ruleId: RULE.toUpperCase(), enabled: true }).success).toBe(false);
    expect(create.safeParse({ ...rule, expression: 'x'.repeat(4097) }).success).toBe(false);
    expect(create.safeParse({ ...rule, expression: 'x'.repeat(4096) }).success).toBe(true);
  });

  it('keeps the list filter narrower than the block target: the vendor rejects ip6 when filtering', () => {
    const list = Cloudflare.actions.listIpAccessRules.input;
    for (const targetType of ['ip', 'ip_range', 'asn', 'country']) {
      expect(list.safeParse({ scope: 'zone', zoneId: ZONE, targetType }).success).toBe(true);
    }
    // POST /firewall/access_rules/rules accepts ip6; the GET filter does not.
    expect(list.safeParse({ scope: 'zone', zoneId: ZONE, targetType: 'ip6' }).success).toBe(false);
    expect(
      Cloudflare.actions.blockIp.input.safeParse({
        scope: 'zone',
        zoneId: ZONE,
        target: '2001:db8::1',
        targetType: 'ip6',
      }).success
    ).toBe(true);
  });
});

describe('Cloudflare firewall unknown ids and repeat calls', () => {
  const entrypoint = `${BASE}/zones/${ZONE}/rulesets/phases/http_request_firewall_custom/entrypoint`;
  const ruleUrl = `${BASE}/zones/${ZONE}/rulesets/${RULESET}/rules/${RULE}`;
  const rule = { expression: '(ip.src eq 192.0.2.1)', action: 'block', description: 'case 7' };

  it.each([
    ['blockIp', { scope: 'zone', target: '198.51.100.4' }],
    ['challengeIp', { scope: 'account', target: 'DE', mode: 'challenge' }],
  ])(
    '%s sends one create per call and surfaces the vendor error of a repeat call',
    async (action, input) => {
      const duplicate = httpError(400);
      client.post.mockResolvedValueOnce(envelope({ id: RULE })).mockRejectedValueOnce(duplicate);
      expect(await run(action, input)).toEqual(envelope({ id: RULE }).data);
      await expect(run(action, input)).rejects.toBe(duplicate);
      expect(client.post).toHaveBeenCalledTimes(2);
      expect(client.get).not.toHaveBeenCalled();
    }
  );

  it.each([['zone'], ['account']])(
    'deleteIpAccessRule on the %s route surfaces the 404 of an unknown or already deleted rule after one request',
    async (scope) => {
      const notFound = httpError(404);
      client.delete.mockRejectedValue(notFound);
      await expect(run('deleteIpAccessRule', { scope, ruleId: RULE })).rejects.toBe(notFound);
      expect(client.delete).toHaveBeenCalledTimes(1);
    }
  );

  it('createFirewallRule called twice adds a second rule and returns the id of the last one', async () => {
    client.post
      .mockResolvedValueOnce(envelope({ id: RULESET, rules: [{ id: RULE, ...rule }] }))
      .mockResolvedValueOnce(
        envelope({
          id: RULESET,
          rules: [
            { id: RULE, ...rule },
            { id: RULESET, ...rule },
          ],
        })
      );
    const input = { ...rule, rulesetId: RULESET };
    expect(((await run('createFirewallRule', input)) as { ruleId: string }).ruleId).toBe(RULE);
    expect(((await run('createFirewallRule', input)) as { ruleId: string }).ruleId).toBe(RULESET);
    expect(client.post).toHaveBeenCalledTimes(2);
  });

  it('createFirewallRule returns a null ruleId when the answer holds no rule', async () => {
    client.post.mockResolvedValue(envelope({ id: RULESET, rules: [] }));
    expect(((await run('createFirewallRule', rule)) as { ruleId: unknown }).ruleId).toBeNull();
  });

  it('createFirewallRule surfaces the write error for an unknown zone', async () => {
    const notFound = httpError(404);
    client.post.mockRejectedValue(notFound);
    await expect(run('createFirewallRule', rule)).rejects.toBe(notFound);
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['updateFirewallRule', 'patch', { ruleId: RULE, enabled: false }],
    ['deleteFirewallRule', 'delete', { rulesetId: RULESET, ruleId: RULE }],
  ] as const)('%s surfaces the 404 of an unknown rule id', async (action, method, input) => {
    const notFound = httpError(404);
    client.get.mockResolvedValue(envelope({ id: RULESET, rules: [{ id: RULE }] }));
    client[method].mockRejectedValue(notFound);
    await expect(run(action, input)).rejects.toBe(notFound);
    expect(client[method]).toHaveBeenCalledTimes(1);
  });

  it('updateFirewallRule throws a failed ruleset lookup unchanged and changes nothing', async () => {
    const failure = httpError(500);
    client.get.mockRejectedValue(failure);
    await expect(run('updateFirewallRule', { ruleId: RULE, enabled: false })).rejects.toBe(failure);
    expect(client.patch).not.toHaveBeenCalled();
  });

  it('updateFirewallRule sends the same patch again on a repeat call and returns the ruleset each time', async () => {
    client.get.mockResolvedValue(
      envelope({ id: RULESET, rules: [{ id: RULE, action: 'block', enabled: true }] })
    );
    client.patch.mockResolvedValue(
      envelope({ id: RULESET, rules: [{ id: RULE, enabled: false }] })
    );
    await run('updateFirewallRule', { ruleId: RULE, enabled: false });
    const second = await run('updateFirewallRule', { ruleId: RULE, enabled: false });
    expect(client.patch).toHaveBeenCalledTimes(2);
    expect(client.patch).toHaveBeenNthCalledWith(2, ruleUrl, { action: 'block', enabled: false });
    expect(second).toEqual(envelope({ id: RULESET, rules: [{ id: RULE, enabled: false }] }).data);
  });

  it('listFirewallRules reads the custom rules entry point of the zone given', async () => {
    client.get.mockResolvedValue(envelope({ id: RULESET, rules: [] }));
    await run('listFirewallRules', { zoneId: ZONE });
    expect(client.get).toHaveBeenCalledWith(entrypoint);
  });
});

describe('Cloudflare firewall inputs', () => {
  const block = { scope: 'zone', target: '198.51.100.4' };
  it.each([
    ['blockIp', true, 'the required inputs only', block],
    ['blockIp', false, 'no target', { scope: 'zone' }],
    ['blockIp', false, 'a scope outside the list', { ...block, scope: 'org' }],
    ['blockIp', false, 'a zone id over 32 characters', { ...block, zoneId: `${ZONE}0` }],
    ['challengeIp', false, 'a mode outside the list', { ...block, mode: 'block' }],
    ['listIpAccessRules', true, 'the required inputs only', { scope: 'account' }],
    ['listIpAccessRules', false, 'perPage above 100', { scope: 'zone', perPage: 101 }],
    ['deleteIpAccessRule', false, 'no rule id', { scope: 'zone' }],
    ['createFirewallRule', false, 'no expression', { action: 'block' }],
    [
      'createFirewallRule',
      false,
      'an action outside the list',
      { expression: 'x', action: 'drop' },
    ],
    ['updateFirewallRule', false, 'no rule id', { enabled: true }],
    ['deleteFirewallRule', false, 'a blank rule id', { ruleId: ' ' }],
    ['listFirewallRules', true, 'raw', { raw: true }],
    ['listFirewallRules', false, 'a limit input the action no longer takes', { limit: 10 }],
  ] as Array<[string, boolean, string, Record<string, unknown>]>)(
    '%s input accepted is %s for %s',
    (action, accepted, _why, input) => {
      expect(Cloudflare.actions[action].input.safeParse(input).success).toBe(accepted);
    }
  );
});
