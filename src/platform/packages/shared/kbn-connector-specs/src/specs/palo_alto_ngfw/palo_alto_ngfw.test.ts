/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import type { AuthTypeDef } from '../../connector_spec';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { addressActions } from './address_actions';
import { commitActions } from './commit_actions';
import { edlActions } from './edl_actions';
import { groupActions } from './group_actions';
import { lookupActions } from './lookup_actions';
import { PaloAltoNgfw } from './palo_alto_ngfw';
import { ruleActions } from './rule_actions';
import { tagActions } from './tags_actions';
import { PanosConfigSchema } from './types';
import { urlActions } from './url_actions';
import {
  expectInputs,
  FIREWALL_CONFIG,
  mockCtx,
  notFound,
  ok,
  runAction,
  sent,
  VSYS_XPATH,
  xml,
} from './test_helpers';

const TOOLS = [
  'commitStatus',
  'getAddress',
  'getAddressGroup',
  'getCustomUrlCategory',
  'getEdl',
  'getEdlEntries',
  'getRule',
  'getUrlCategory',
  'listAddressGroups',
  'listApplications',
  'listEdls',
  'listRegisteredIps',
  'listRegisteredUsers',
  'listRules',
  'pushStatus',
  'queryTrafficLogs',
  'securityPolicyMatch',
];

describe('Palo Alto Next-Gen Firewall connector', () => {
  it('declares the metadata, the X-PAN-KEY header with the CA fields and both features', () => {
    expect(PaloAltoNgfw.metadata).toMatchObject({
      id: '.palo_alto_ngfw',
      displayName: 'Palo Alto Next-Gen Firewall',
      minimumLicense: 'enterprise',
      supportedFeatureIds: ['workflows', 'agentBuilder'],
    });
    expect(PaloAltoNgfw.auth?.types).toEqual([
      expect.objectContaining({
        type: 'api_key_header_with_tls',
        defaults: { headerField: 'X-PAN-KEY' },
      }),
    ]);
    expect(PaloAltoNgfw.test?.enabled).toBe(true);
  });

  it('sends the key in X-PAN-KEY and offers the CA certificate upload and verification mode', () => {
    const { schema } = getSchemaForAuthType(PaloAltoNgfw.auth?.types[0] as AuthTypeDef);
    const authType = 'api_key_header_with_tls';
    expect(schema.parse({ authType, apiKey: 'key' })).toEqual({
      authType,
      apiKey: 'key',
      headerField: 'X-PAN-KEY',
    });
    const caCert = '-----BEGIN CERTIFICATE-----';
    expect(
      schema.parse({ authType, apiKey: 'key', caCert, verificationMode: 'certificate' })
    ).toEqual({
      authType,
      apiKey: 'key',
      headerField: 'X-PAN-KEY',
      caCert,
      verificationMode: 'certificate',
    });
    // The meta of an optional field sits on what it wraps.
    const innerMeta = (field: z.ZodType) => (field as z.ZodOptional<z.ZodType>).unwrap().meta();
    expect(innerMeta(schema.shape.caCert)).toMatchObject({ widget: 'fileUpload', sensitive: true });
    expect(innerMeta(schema.shape.verificationMode)).toBeDefined();
    expect(schema.shape.headerField.meta()).toMatchObject({ hidden: true });
  });

  it('exposes 41 actions; only the reads are agent tools', () => {
    const actions = Object.entries(PaloAltoNgfw.actions);
    expect(actions).toHaveLength(41);
    expect(
      actions
        .filter(([, action]) => action.isTool)
        .map(([name]) => name)
        .sort()
    ).toEqual(TOOLS);
    for (const [, action] of actions) {
      expect(action.isTool ? action.scope : 'n/a').toBe(action.isTool ? 'read' : 'n/a');
    }
  });

  it('accepts only an https management URL and the two connection modes', () => {
    const schema = PanosConfigSchema;
    expect(
      schema.safeParse({
        url: 'https://panorama.example.com',
        deviceGroup: 'dg',
      }).success
    ).toBe(true);
    expect(schema.safeParse({ url: 'http://panorama.example.com' }).success).toBe(false);
    expect(
      schema.safeParse({
        url: 'https://fw.example.com',
        connectionMode: 'cluster',
      }).success
    ).toBe(false);
    expect(schema.parse({ url: 'https://fw.example.com' }).connectionMode).toBe('panorama');
    expect(schema.shape.url.meta()).toMatchObject({
      validate: { allowedHosts: true },
    });
  });

  it('has no option to skip certificate verification', () => {
    expect(Object.keys(PanosConfigSchema.shape).sort()).toEqual([
      'connectionMode',
      'deviceGroup',
      'targetSerial',
      'template',
      'url',
      'vsys',
    ]);
  });

  it('takes each action from exactly one area file', () => {
    const names = [
      tagActions,
      addressActions,
      groupActions,
      urlActions,
      edlActions,
      ruleActions,
      commitActions,
      lookupActions,
    ].flatMap((area) => Object.keys(area));
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual(Object.keys(PaloAltoNgfw.actions).sort());
  });

  it('gives the actions that can overwrite an existing object scope destroy', () => {
    for (const name of [
      'createAddress',
      'createAddressGroup',
      'createEdl',
      'createRule',
      'blockApplication',
      'blockIp',
      'blockUrl',
    ]) {
      expect({ name, scope: PaloAltoNgfw.actions[name].scope }).toEqual({
        name,
        scope: 'destroy',
      });
    }
  });
});

describe('list actions return one window of the list', () => {
  const three = (entries: string) => ok(`<result>${entries}</result>`);
  const configLists: Array<[string, string]> = [
    ['listRules', '/rulebase/security/rules'],
    ['listAddressGroups', '/address-group'],
    ['listEdls', '/external-list'],
  ];
  const cases: Array<[string, Record<string, unknown>, string, unknown[]]> = [
    [
      'getEdlEntries',
      { name: 'feed', listType: 'ip' },
      '<external-list><name>feed</name><valid-members><member>192.0.2.1</member><member>192.0.2.2</member><member>192.0.2.3</member></valid-members></external-list>',
      ['192.0.2.1', '192.0.2.2', '192.0.2.3'],
    ],
    [
      'listRegisteredIps',
      {},
      '<entry ip="192.0.2.1"/><entry ip="192.0.2.2"/><entry ip="192.0.2.3"/>',
      [{ ip: '192.0.2.1' }, { ip: '192.0.2.2' }, { ip: '192.0.2.3' }],
    ],
    [
      'listRegisteredUsers',
      {},
      '<entry user="a"/><entry user="b"/><entry user="c"/>',
      [{ user: 'a' }, { user: 'b' }, { user: 'c' }],
    ],
  ];

  it.each(configLists)(
    '%s asks the device for the window and one more entry, and reports truncated',
    async (name, node) => {
      const ctx = mockCtx(
        [
          three('<entry name="c"/><entry name="d"/><entry name="e"/>'),
          three('<entry name="e"/>'),
          xml('<result/>', 'success', '7'),
        ],
        FIREWALL_CONFIG
      );
      await expect(runAction(name, ctx, { limit: 2, offset: 2 })).resolves.toEqual({
        truncated: true,
        entry: [{ name: 'c' }, { name: 'd' }],
      });
      await expect(runAction(name, ctx, { limit: 2, offset: 4 })).resolves.toEqual({
        truncated: false,
        entry: [{ name: 'e' }],
      });
      await expect(runAction(name, ctx, {})).resolves.toEqual({
        truncated: false,
        entry: [],
      });
      expect(sent(ctx).map((request) => request.form.xpath)).toEqual([
        `${VSYS_XPATH}${node}/entry[position() > 2 and position() <= 5]`,
        `${VSYS_XPATH}${node}/entry[position() > 4 and position() <= 7]`,
        `${VSYS_XPATH}${node}/entry[position() > 0 and position() <= 26]`,
      ]);
    }
  );

  it.each(cases)(
    '%s returns limit entries from offset with total and truncated',
    async (name, input, inner, all) => {
      const ctx = mockCtx([three(inner), three(inner), three(inner)], FIREWALL_CONFIG);
      await expect(runAction(name, ctx, { ...input, limit: 2 })).resolves.toMatchObject({
        total: 3,
        truncated: true,
        entry: all.slice(0, 2),
      });
      await expect(runAction(name, ctx, { ...input, limit: 2, offset: 2 })).resolves.toMatchObject({
        total: 3,
        truncated: false,
        entry: all.slice(2),
      });
      await expect(runAction(name, ctx, { ...input, limit: 3 })).resolves.toMatchObject({
        total: 3,
        truncated: false,
        entry: all,
      });
    }
  );

  it.each([
    ...configLists.map(([name]) => [name, {}] as const),
    ...cases.map(([name, input]) => [name, input] as const),
  ])('%s bounds limit and offset', (name, input) => {
    expectInputs(name, [
      [{ ...input, limit: 1, offset: 0 }, true],
      [{ ...input, limit: 1000 }, true],
      [{ ...input, limit: 1001 }, false],
      [{ ...input, limit: 0 }, false],
      [{ ...input, offset: -1 }, false],
    ]);
  });

  it('returns 25 entries by default', async () => {
    const entries = Array.from({ length: 26 }, (_, i) => `<entry name="r${i}"/>`).join('');
    const ctx = mockCtx([three(entries)], FIREWALL_CONFIG);
    const result = await runAction('listRules', ctx, {});
    expect({
      truncated: result.truncated,
      returned: (result.entry as unknown[]).length,
    }).toEqual({ truncated: true, returned: 25 });
  });

  it('getEdlEntries returns an empty window for a list without valid members', async () => {
    const ctx = mockCtx(
      [
        ok(
          '<result><external-list><name>feed</name><total-valid>0</total-valid><valid-members/></external-list></result>'
        ),
      ],
      FIREWALL_CONFIG
    );
    await expect(
      runAction('getEdlEntries', ctx, { name: 'feed', listType: 'ip' })
    ).resolves.toEqual({
      name: 'feed',
      'total-valid': '0',
      total: 0,
      truncated: false,
      entry: [],
    });
  });
});

describe('repeat calls of the state-changing actions', () => {
  const panorama = {
    url: 'https://panorama.example.com',
    connectionMode: 'panorama',
    deviceGroup: 'dg',
    template: 'tpl',
  };
  const cases: Array<[string, Record<string, unknown>]> = [
    ['registerIpTag', { ip: '192.0.2.10', tags: ['bad-ip'] }],
    ['unregisterIpTag', { ip: '192.0.2.10', tags: ['bad-ip'] }],
    ['registerUserTag', { user: 'jdoe', tags: ['risky'] }],
    ['unregisterUserTag', { user: 'jdoe', tags: ['risky'] }],
    ['createAddress', { name: 'a', type: 'ip-netmask', value: '192.0.2.10' }],
    ['deleteAddress', { name: 'a' }],
    ['createAddressGroup', { name: 'g', groupType: 'dynamic', filter: "'bad-ip'" }],
    ['editAddressGroup', { name: 'g', add: ['a'] }],
    ['editAddressGroup', { name: 'g', remove: 'b' }],
    ['deleteAddressGroup', { name: 'g' }],
    ['blockIp', { ip: '192.0.2.10', groupName: 'g' }],
    ['unblockIp', { ip: '192.0.2.10', groupName: 'g' }],
    ['blockUrl', { url: 'example.com', categoryName: 'c' }],
    ['unblockUrl', { url: 'example.com', categoryName: 'c' }],
    ['commit', { description: 'd' }],
    ['pushToDeviceGroup', {}],
    ['createEdl', { name: 'f', listType: 'ip', sourceUrl: 'https://l.example.com/x' }],
    ['editEdl', { name: 'f', listType: 'ip', sourceUrl: 'https://l.example.com/x' }],
    ['refreshEdl', { name: 'f', listType: 'ip' }],
    ['deleteEdl', { name: 'f' }],
    ['createRule', { name: 'r', action: 'deny' }],
    ['editRule', { name: 'r', field: 'action', value: ['deny'] }],
    ['deleteRule', { name: 'r' }],
    ['moveRule', { name: 'r', where: 'top' }],
    ['blockApplication', { name: 'r', application: 'bittorrent' }],
  ];

  it.each(cases)(
    '%s sends the identical request again and returns the same result',
    async (name, input) => {
      // editRule reads the rule before the change: that answer carries it.
      const answer = name === 'editRule' ? ok('<result><entry name="r"/></result>') : ok();
      const ctx = mockCtx(
        Array.from({ length: 8 }, () => answer),
        panorama
      );
      const first = await runAction(name, ctx, input);
      const sentFirst = sent(ctx);
      ctx.client.request.mockClear();
      const second = await runAction(name, ctx, input);
      expect(sent(ctx)).toEqual(sentFirst);
      expect(second).toEqual(first);
    }
  );
});

describe('already in the target state', () => {
  it.each([
    ['deleteAddressGroup', { name: 'g' }, 'outcome', 'notFound'],
    ['unregisterUserTag', { user: 'jdoe', tags: ['risky'] }, 'outcome', 'notFound'],
  ])(
    '%s reports notFound when the device says it is not there',
    async (name, input, key, value) => {
      const ctx = mockCtx([notFound()], {
        url: 'https://fw.example.com',
        connectionMode: 'firewall',
      });
      await expect(runAction(name, ctx, input)).resolves.toMatchObject({
        [key]: value,
      });
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    }
  );
});
