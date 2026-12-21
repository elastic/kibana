/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { JuniperSrx } from './juniper_srx';
import {
  expectInputs,
  jsonReply,
  mockCtx,
  policiesJson,
  runAction,
  sentBodies,
  xmlReply,
} from './test_helpers';

const READ_PREFIX = '<get-configuration database="candidate" format="json"><configuration>';

const DENY_POLICY = {
  name: 'SOAR-BLOCK-IP',
  match: {
    'source-address': ['SOAR-CONTAINMENT'],
    'destination-address': ['any'],
    application: ['any'],
  },
  then: { deny: [null] },
};

const SUSPENDED_POLICY = {
  '@': { inactive: true },
  name: 'SOAR-TEST-POLICY',
  match: { 'source-address': ['any'], application: ['junos-ping'] },
  then: { deny: [null] },
};

describe('listSecurityPolicies', () => {
  it('reads the candidate configuration by default and sends no filter when none was given', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(jsonReply(policiesJson([DENY_POLICY]))),
    });
    const result = await runAction('listSecurityPolicies', ctx, {});
    expect(sentBodies(ctx)).toEqual([
      `${READ_PREFIX}<security><policies/></security></configuration></get-configuration>`,
    ]);
    expect(result).toMatchObject({ database: 'candidate', count: 1, truncated: false });
    expect(result.policies).toEqual([
      {
        name: 'SOAR-BLOCK-IP',
        fromZone: 'trust',
        toZone: 'untrust',
        inactive: false,
        action: 'deny',
        match: {
          sourceAddresses: ['SOAR-CONTAINMENT'],
          destinationAddresses: ['any'],
          applications: ['any'],
        },
      },
    ]);
  });

  it('narrows the subtree with the zone pair and the policy name', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(jsonReply(policiesJson([DENY_POLICY]))),
    });
    await runAction('listSecurityPolicies', ctx, {
      fromZone: 'trust',
      toZone: 'untrust',
      policyName: 'SOAR-BLOCK-IP',
    });
    expect(sentBodies(ctx)[0]).toBe(
      `${READ_PREFIX}<security><policies><policy><from-zone-name>trust</from-zone-name>` +
        '<to-zone-name>untrust</to-zone-name><policy><name>SOAR-BLOCK-IP</name></policy>' +
        '</policy></policies></security></configuration></get-configuration>'
    );
  });

  it('takes the zone filter only as a complete pair, which is all the device accepts', () => {
    expectInputs('listSecurityPolicies', [
      [{}, true],
      [{ fromZone: 'trust', toZone: 'untrust' }, true],
      [{ policyName: 'SOAR-BLOCK-IP' }, true],
      [{ fromZone: 'trust' }, false],
      [{ toZone: 'untrust' }, false],
      [{ fromZone: 'trust', policyName: 'SOAR-BLOCK-IP' }, false],
    ]);
  });

  it('reads the committed configuration when asked, which hides a staged edit', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonReply(policiesJson([]))) });
    await runAction('listSecurityPolicies', ctx, { database: 'committed' });
    expect(sentBodies(ctx)[0]).toContain('database="committed"');
  });

  it('shows a suspended policy with its inactive flag, which the operational view would hide', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(jsonReply(policiesJson([SUSPENDED_POLICY]))),
    });
    const result = await runAction('listSecurityPolicies', ctx, {});
    expect(result.policies).toMatchObject([{ name: 'SOAR-TEST-POLICY', inactive: true }]);
  });

  it('cuts the answer at the limit and says it did', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(jsonReply(policiesJson([DENY_POLICY, SUSPENDED_POLICY]))),
    });
    const result = await runAction('listSecurityPolicies', ctx, { limit: 1 });
    expect(result).toMatchObject({ count: 1, truncated: true });
  });

  it('returns an empty list rather than an error when the subtree is empty', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonReply({ configuration: {} })) });
    const result = await runAction('listSecurityPolicies', ctx, {});
    expect(result).toMatchObject({ count: 0, policies: [], truncated: false });
  });
});

describe('listApplications', () => {
  const applicationsReply = jsonReply({
    configuration: {
      applications: {
        application: [
          { name: 'junos-http', protocol: 'tcp', 'destination-port': '80' },
          { name: 'soar-custom', protocol: 'tcp', 'destination-port': '8443' },
        ],
        'application-set': [
          { name: 'junos-web', application: [{ name: 'junos-http' }, { name: 'junos-https' }] },
        ],
      },
    },
  });

  it('asks for the inherited defaults, because the junos entries live in a hidden group', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) });
    await runAction('listApplications', ctx, {});
    expect(sentBodies(ctx)[0]).toBe(
      '<get-configuration database="committed" format="json" inherit="defaults">' +
        '<configuration><applications/></configuration></get-configuration>'
    );
  });

  it('leaves the inherited defaults out when they were not asked for', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) });
    await runAction('listApplications', ctx, { includePredefined: false });
    expect(sentBodies(ctx)[0]).not.toContain('inherit=');
  });

  it('lists nested application sets as members', async () => {
    // A Junos application set can hold other sets. Reading only `application` returned members: []
    // for a set built from nested sets, understating what blocking that set would affect.
    const nested = jsonReply({
      configuration: {
        applications: {
          'application-set': [
            {
              name: 'SOAR-NESTED',
              'application-set': [{ name: 'SOAR-INNER-A' }, { name: 'SOAR-INNER-B' }],
            },
          ],
        },
      },
    });
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(nested) });
    const result = await runAction('listApplications', ctx, {});
    expect(result.applications).toEqual([
      {
        name: 'SOAR-NESTED',
        type: 'application-set',
        protocol: undefined,
        destinationPort: undefined,
        members: ['SOAR-INNER-A', 'SOAR-INNER-B'],
      },
    ]);
  });

  it('returns applications and application sets with their members', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) });
    const result = await runAction('listApplications', ctx, {});
    expect(result.applications).toEqual([
      {
        name: 'junos-http',
        type: 'application',
        protocol: 'tcp',
        destinationPort: '80',
        members: [],
      },
      {
        name: 'soar-custom',
        type: 'application',
        protocol: 'tcp',
        destinationPort: '8443',
        members: [],
      },
      {
        name: 'junos-web',
        type: 'application-set',
        protocol: undefined,
        destinationPort: undefined,
        members: ['junos-http', 'junos-https'],
      },
    ]);
  });

  it('applies the name filter itself, because the device has none for a configuration read', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) });
    const result = await runAction('listApplications', ctx, { nameContains: 'custom' });
    expect(result).toMatchObject({ count: 1 });
    expect(result.applications).toMatchObject([{ name: 'soar-custom' }]);
  });

  it('trims the name filter and reads a blank one as no filter', async () => {
    const trimmed = await runAction(
      'listApplications',
      mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) }),
      { nameContains: '  custom  ' }
    );
    expect(trimmed).toMatchObject({ count: 1 });

    const everything = await runAction(
      'listApplications',
      mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) }),
      {}
    );
    const blank = await runAction(
      'listApplications',
      mockCtx({ request: jest.fn().mockResolvedValue(applicationsReply) }),
      { nameContains: ' ' }
    );
    expect(blank.count).toBe(everything.count);
    expect(blank.count).toBeGreaterThan(1);
  });
});

describe('getSystemInformation', () => {
  it('reads each field by name out of the operational JSON shape', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(
        jsonReply({
          'system-information': [
            {
              'host-name': [{ data: 'srx-lab' }],
              'hardware-model': [{ data: 'vSRX' }],
              'os-name': [{ data: 'junos' }],
              'os-version': [{ data: '23.2R2.21' }],
            },
          ],
        })
      ),
    });
    const result = await runAction('getSystemInformation', ctx, {});
    expect(sentBodies(ctx)).toEqual(['<get-system-information/>']);
    expect(result).toEqual({
      hostName: 'srx-lab',
      model: 'vSRX',
      family: 'junos',
      osRelease: '23.2R2.21',
    });
  });

  it('reads the same fields out of the XML form', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            '<system-information><host-name>srx-lab</host-name><hardware-model>vSRX</hardware-model>' +
              '<os-name>junos</os-name><os-version>23.2R2.21</os-version></system-information>'
          )
        ),
    });
    const result = await runAction('getSystemInformation', ctx, {});
    expect(result).toMatchObject({ hostName: 'srx-lab', osRelease: '23.2R2.21' });
  });
});

describe('executeRpc', () => {
  it('accepts only the names on the connector list', () => {
    expectInputs('executeRpc', [
      [{ rpc: 'get-chassis-inventory' }, true],
      [{ rpc: 'get-system-information' }, true],
      [{ rpc: 'get-zones-information' }, true],
      // The name the command suggests; the device refuses it as a syntax error.
      [{ rpc: 'get-security-zone-information' }, false],
      [{ rpc: 'load-configuration' }, false],
      [{ rpc: 'commit-configuration' }, false],
      [{ rpc: 'clear-flow-session' }, false],
      [{ rpc: 'request-system-reboot' }, false],
      [{ rpc: 'rollback-config' }, false],
      [{ rpc: 'get-rollback-information' }, false],
      [{ rpc: 'get-anything-that-reads' }, false],
      [{ rpc: '<get-system-information/>' }, false],
    ]);
  });

  it('refuses raw request text and anything but plain name-and-value parameters', () => {
    expectInputs('executeRpc', [
      [
        {
          rpc: 'get-interface-information',
          parameters: [{ name: 'interface-name', value: 'ge-0/0/0' }],
        },
        true,
      ],
      [{ rpc: 'get-interface-information', parameters: [{ name: 'Bad-Name', value: 'x' }] }, false],
      [{ rpc: 'get-interface-information', parameters: [{ name: '1name', value: 'x' }] }, false],
      [
        { rpc: 'get-interface-information', parameters: [{ name: 'a', value: 'x', extra: 1 }] },
        false,
      ],
      [{ rpc: 'get-interface-information', parameters: [{ name: 'a' }] }, false],
      [
        {
          rpc: 'get-interface-information',
          parameters: Array.from({ length: 20 }, () => ({ name: 'a', value: 'x' })),
        },
        true,
      ],
      [
        {
          rpc: 'get-interface-information',
          parameters: Array.from({ length: 21 }, () => ({ name: 'a', value: 'x' })),
        },
        false,
      ],
      [{ rpc: 'get-interface-information', rawXml: '<x/>' }, false],
    ]);
  });

  it('ties the configuration read to an allowed subtree and nothing else', () => {
    expectInputs('executeRpc', [
      [{ rpc: 'get-configuration' }, false],
      [{ rpc: 'get-configuration', hierarchy: 'security-policies' }, true],
      [{ rpc: 'get-configuration', hierarchy: 'system' }, false],
      [{ rpc: 'get-configuration', hierarchy: 'security' }, false],
      [{ rpc: 'get-system-information', hierarchy: 'applications' }, false],
      [
        {
          rpc: 'get-configuration',
          hierarchy: 'applications',
          parameters: [{ name: 'a', value: 'b' }],
        },
        false,
      ],
      [{ rpc: 'get-configuration', hierarchy: 'applications', compare: 'rollback' }, true],
      [
        {
          rpc: 'get-configuration',
          hierarchy: 'applications',
          compare: 'rollback',
          rollbackIndex: 0,
        },
        true,
      ],
      [{ rpc: 'get-configuration', hierarchy: 'applications', rollbackIndex: 0 }, false],
      [{ rpc: 'get-system-information', compare: 'rollback' }, false],
    ]);
  });

  it('rejects a name that is not on the list at the action input schema itself', () => {
    const schema = JuniperSrx.actions.executeRpc.input;
    const refused = schema.safeParse({ rpc: 'request-system-reboot' });
    expect(refused.success).toBe(false);
    expect(JSON.stringify(refused.error?.issues)).toContain('invalid_value');
    expect(schema.safeParse({ rpc: 'get-chassis-inventory' }).success).toBe(true);
  });

  it('rejects a configuration read with no subtree at the action input schema itself', () => {
    const refused = JuniperSrx.actions.executeRpc.input.safeParse({ rpc: 'get-configuration' });
    expect(refused.success).toBe(false);
    expect(JSON.stringify(refused.error?.issues)).toContain(
      'get-configuration needs hierarchy and takes no parameters'
    );
  });

  it('builds the request document itself from the name and the parameters', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(jsonReply({ 'chassis-inventory': [{}] })),
    });
    const result = await runAction('executeRpc', ctx, {
      rpc: 'get-chassis-inventory',
      parameters: [{ name: 'detail', value: 'a<b' }],
    });
    expect(sentBodies(ctx)).toEqual([
      '<get-chassis-inventory><detail>a&lt;b</detail></get-chassis-inventory>',
    ]);
    expect(result).toMatchObject({ rpc: 'get-chassis-inventory', format: 'json' });
  });

  it('builds the configuration read from the allowed subtree', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonReply({ configuration: {} })) });
    await runAction('executeRpc', ctx, {
      rpc: 'get-configuration',
      hierarchy: 'security-address-book',
    });
    expect(sentBodies(ctx)[0]).toBe(
      `${READ_PREFIX}<security><address-book/></security></configuration></get-configuration>`
    );
  });

  it('asks for text when it is comparing against an earlier configuration', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            '<configuration-information><configuration-output>[edit]</configuration-output></configuration-information>'
          )
        ),
    });
    const result = await runAction('executeRpc', ctx, {
      rpc: 'get-configuration',
      hierarchy: 'security-policies',
      compare: 'rollback',
      rollbackIndex: 2,
    });
    expect(sentBodies(ctx)[0]).toBe(
      '<get-configuration database="candidate" format="text" compare="rollback" rollback="2">' +
        '<configuration><security><policies/></security></configuration></get-configuration>'
    );
    expect(result.format).toBe('xml');
  });

  it('fails when the device refuses an unknown element with HTTP 200', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            '<rpc-reply xmlns:xnm="x"><xnm:error><token>bogus-child</token><message>syntax error</message></xnm:error></rpc-reply>'
          )
        ),
    });
    await expect(runAction('executeRpc', ctx, { rpc: 'get-system-information' })).rejects.toThrow(
      'Juniper SRX executeRpc was refused by the device: syntax error'
    );
  });
});
