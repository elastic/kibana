/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expectInputs, mockCtx, runAction, sentBodies, xmlReply } from './test_helpers';

const CONFIGURATION = (inner: string) =>
  `<configuration xmlns:junos="http://xml.juniper.net/junos/*/junos" junos:commit-user="api-developer">${inner}</configuration>`;

describe('listSecurityPolicies', () => {
  it('reads the policies subtree and returns each zone-pair policy', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            CONFIGURATION(
              `<security><policies><policy><from-zone-name>trust</from-zone-name><to-zone-name>untrust</to-zone-name><policy><name>SOAR-BLOCK-IP</name><match><source-address>SOAR-CONTAINMENT</source-address><destination-address>any</destination-address><application>junos-http</application><application>junos-ftp</application></match><then><deny/></then></policy><policy inactive="inactive"><name>allow-web</name><match><source-address>any</source-address><destination-address>any</destination-address><application>any</application></match><then><permit>\n</permit></then></policy></policy></policies></security>`
            )
          )
        ),
    });
    const result = await runAction('listSecurityPolicies', ctx, {
      fromZone: 'trust',
      toZone: 'untrust',
    });
    expect(sentBodies(ctx)).toEqual([
      '<get-configuration database="candidate"><configuration><security><policies><policy><from-zone-name>trust</from-zone-name><to-zone-name>untrust</to-zone-name></policy></policies></security></configuration></get-configuration>',
    ]);
    expect(result).toEqual({
      database: 'candidate',
      count: 2,
      truncated: false,
      policies: [
        {
          name: 'SOAR-BLOCK-IP',
          fromZone: 'trust',
          toZone: 'untrust',
          inactive: false,
          action: 'deny',
          match: {
            sourceAddresses: ['SOAR-CONTAINMENT'],
            destinationAddresses: ['any'],
            applications: ['junos-http', 'junos-ftp'],
          },
        },
        {
          name: 'allow-web',
          fromZone: 'trust',
          toZone: 'untrust',
          inactive: true,
          action: 'permit',
          match: { sourceAddresses: ['any'], destinationAddresses: ['any'], applications: ['any'] },
        },
      ],
    });
  });

  it('reports every policy of a deactivated zone pair as inactive', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            CONFIGURATION(
              `<security><policies><policy inactive="inactive"><from-zone-name>trust</from-zone-name><to-zone-name>untrust</to-zone-name><policy><name>SOAR-BLOCK-IP</name><then><deny/></then></policy></policy></policies></security>`
            )
          )
        ),
    });
    const result = (await runAction('listSecurityPolicies', ctx, {})) as {
      policies: Array<{ name: string; inactive: boolean }>;
    };
    expect(result.policies.map(({ name, inactive }) => ({ name, inactive }))).toEqual([
      { name: 'SOAR-BLOCK-IP', inactive: true },
    ]);
  });

  it('reports policies as inactive when the policies element itself is deactivated', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            CONFIGURATION(
              `<security><policies inactive="inactive"><policy><from-zone-name>trust</from-zone-name><to-zone-name>untrust</to-zone-name><policy><name>SOAR-BLOCK-IP</name><then><deny/></then></policy></policy></policies></security>`
            )
          )
        ),
    });
    const result = (await runAction('listSecurityPolicies', ctx, {})) as {
      policies: Array<{ name: string; inactive: boolean }>;
    };
    expect(result.policies.map(({ name, inactive }) => ({ name, inactive }))).toEqual([
      { name: 'SOAR-BLOCK-IP', inactive: true },
    ]);
  });

  it('needs both zones or neither', () => {
    expectInputs('listSecurityPolicies', [
      [{}, true],
      [{ fromZone: 'trust' }, false],
      [{ policyName: 'x', database: 'committed' }, true],
    ]);
  });
});

describe('listApplications', () => {
  it('reads applications with the inherited defaults and filters by name', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            CONFIGURATION(
              `<applications><application><name>SOAR-TEST-APP</name><protocol>tcp</protocol><destination-port>9099</destination-port></application><application><name>junos-http</name></application><application-set><name>SOAR-TEST-APPSET</name><application><name>SOAR-TEST-APP</name></application><application-set><name>SOAR-NESTED</name></application-set></application-set></applications>`
            )
          )
        ),
    });
    const result = await runAction('listApplications', ctx, { nameContains: ' SOAR ' });
    expect(sentBodies(ctx)).toEqual([
      '<get-configuration database="committed" inherit="defaults"><configuration><applications/></configuration></get-configuration>',
    ]);
    expect(result).toEqual({
      count: 2,
      truncated: false,
      applications: [
        {
          name: 'SOAR-TEST-APP',
          type: 'application',
          protocol: 'tcp',
          destinationPort: '9099',
          members: [],
        },
        {
          name: 'SOAR-TEST-APPSET',
          type: 'application-set',
          protocol: undefined,
          destinationPort: undefined,
          members: ['SOAR-TEST-APP', 'SOAR-NESTED'],
        },
      ],
    });
  });
});

describe('getSystemInformation', () => {
  it('returns the host name, model, family and release', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            '<system-information><hardware-model>vSRX</hardware-model><os-name>junos-es</os-name><os-version>23.2R2.21</os-version><host-name>dds-srx</host-name></system-information>'
          )
        ),
    });
    await expect(runAction('getSystemInformation', ctx)).resolves.toEqual({
      hostName: 'dds-srx',
      model: 'vSRX',
      family: 'junos-es',
      osRelease: '23.2R2.21',
    });
    expect(sentBodies(ctx)).toEqual(['<get-system-information/>']);
  });
});

describe('executeRpc', () => {
  it('runs an allowed request with its parameters and returns the reply', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply('<interface-information><physical-interface/></interface-information>')
        ),
    });
    await expect(
      runAction('executeRpc', ctx, {
        rpc: 'get-interface-information',
        parameters: [{ name: 'interface-name', value: 'ge-0/0/0' }],
      })
    ).resolves.toEqual({ rpc: 'get-interface-information', result: { 'physical-interface': '' } });
    expect(sentBodies(ctx)).toEqual([
      '<get-interface-information><interface-name>ge-0/0/0</interface-name></get-interface-information>',
    ]);
  });

  it('reads an allowed subtree difference for get-configuration with compare', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            '<configuration-information><configuration-output>[edit]</configuration-output></configuration-information>'
          )
        ),
    });
    await runAction('executeRpc', ctx, {
      rpc: 'get-configuration',
      hierarchy: 'security-address-book',
      compare: 'rollback',
    });
    expect(sentBodies(ctx)).toEqual([
      '<get-configuration database="candidate" compare="rollback" rollback="0" format="text"><configuration><security><address-book/></security></configuration></get-configuration>',
    ]);
  });

  it('refuses a request that is not on the list and a whole-configuration read', () => {
    expectInputs('executeRpc', [
      [{ rpc: 'get-system-information' }, true],
      [{ rpc: 'load-configuration' }, false],
      [{ rpc: 'get-configuration' }, false],
      [{ rpc: 'get-configuration', hierarchy: 'system' }, false],
      [{ rpc: 'get-system-information', rollbackIndex: 1 }, false],
    ]);
  });
});
