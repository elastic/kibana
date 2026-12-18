/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  applicationsJson,
  expectInputs,
  jsonReply,
  LOAD_SUCCESS,
  mockCtx,
  policiesJson,
  runAction,
  sentBodies,
  textPlainXmlReply,
} from './test_helpers';

const DENY_APP = {
  name: 'SOAR-BLOCK-APP',
  match: {
    'source-address': ['any'],
    'destination-address': ['any'],
    application: ['junos-ftp'],
  },
  then: { deny: [null] },
};

const TEST_POLICY = {
  name: 'SOAR-TEST-POLICY',
  match: { 'source-address': ['any'], application: ['junos-ping'] },
  then: { deny: [null] },
};

const POLICY_CONFIG = {
  denyPolicyName: 'SOAR-BLOCK-APP',
  fromZone: 'trust',
  toZone: 'untrust',
};

const lookupThenWrite = (policies: Array<Record<string, unknown>>) =>
  jest
    .fn()
    .mockResolvedValueOnce(jsonReply(policiesJson(policies)))
    .mockResolvedValueOnce(textPlainXmlReply(LOAD_SUCCESS));

/** blockApplication reads the policy, then the applications, before it writes. */
const policyAppsThenWrite = (policies: Array<Record<string, unknown>>, applications: string[]) =>
  jest
    .fn()
    .mockResolvedValueOnce(jsonReply(policiesJson(policies)))
    .mockResolvedValueOnce(jsonReply(applicationsJson(applications)))
    .mockResolvedValueOnce(textPlainXmlReply(LOAD_SUCCESS));

describe('policy action input rules', () => {
  it('leaves the policy and both zones optional on an application action', () => {
    expectInputs('blockApplication', [
      [{ applicationName: 'junos-http' }, true],
      [{ applicationName: 'junos-http', policyName: 'P', fromZone: 'a', toZone: 'b' }, true],
      [{ applicationName: '' }, false],
      [{ applicationName: ' ' }, false],
      [{ applicationName: 'a'.repeat(64) }, false],
      [{ applicationName: '-starts-with-dash' }, false],
      [{ applicationName: 'junos-http', extra: 1 }, false],
    ]);
  });

  it('requires the policy and both zones on a policy state action', () => {
    expectInputs('disableSecurityPolicy', [
      [{ policyName: 'P', fromZone: 'trust', toZone: 'untrust' }, true],
      [{ policyName: 'P', fromZone: 'trust' }, false],
      [{ policyName: 'P', toZone: 'untrust' }, false],
      [{ fromZone: 'trust', toZone: 'untrust' }, false],
      [{ policyName: '', fromZone: 'trust', toZone: 'untrust' }, false],
    ]);
  });
});

describe('blockApplication', () => {
  it('reads the policy and the applications, then stages the match statement', async () => {
    const ctx = mockCtx({
      config: POLICY_CONFIG,
      request: policyAppsThenWrite([DENY_APP], ['junos-ftp', 'junos-http']),
    });
    const result = await runAction('blockApplication', ctx, { applicationName: 'junos-http' });

    const [lookup, applications, write] = sentBodies(ctx);
    expect(lookup).toBe(
      '<get-configuration database="candidate" format="json"><configuration><security>' +
        '<policies/></security></configuration></get-configuration>'
    );
    expect(applications).toBe(
      '<get-configuration database="candidate" format="json" inherit="defaults">' +
        '<configuration><applications/></configuration></get-configuration>'
    );
    expect(write).toContain(
      '<configuration-set>set security policies from-zone trust to-zone untrust policy ' +
        'SOAR-BLOCK-APP match application junos-http</configuration-set>'
    );
    expect(result).toEqual({
      staged: true,
      outcome: 'staged',
      policy: { name: 'SOAR-BLOCK-APP', fromZone: 'trust', toZone: 'untrust' },
      applications: ['junos-ftp', 'junos-http'],
      statements: [
        'set security policies from-zone trust to-zone untrust policy SOAR-BLOCK-APP match application junos-http',
      ],
      committed: false,
    });
  });

  it('refuses a policy whose application match is the catch-all value', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(
        jsonReply(policiesJson([{ ...DENY_APP, match: { application: ['any'] } }]))
      );
    await expect(
      runAction('blockApplication', mockCtx({ config: POLICY_CONFIG, request }), {
        applicationName: 'junos-http',
      })
    ).rejects.toThrow('matches every application');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('succeeds without staging anything when the application is already matched', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([DENY_APP])));
    const result = await runAction(
      'blockApplication',
      mockCtx({ config: POLICY_CONFIG, request }),
      { applicationName: 'junos-ftp' }
    );
    expect(result).toMatchObject({ staged: false, outcome: 'alreadyPresent', statements: [] });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails when the policy does not exist in that zone pair', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([TEST_POLICY])));
    await expect(
      runAction('blockApplication', mockCtx({ config: POLICY_CONFIG, request }), {
        applicationName: 'junos-http',
      })
    ).rejects.toThrow(
      'security policy "SOAR-BLOCK-APP" does not exist from zone "trust" to zone "untrust"'
    );
  });

  it('refuses an application the device does not know, before staging anything', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(jsonReply(policiesJson([DENY_APP])))
      .mockResolvedValueOnce(jsonReply(applicationsJson(['junos-ftp'], ['junos-mail'])));
    await expect(
      runAction('blockApplication', mockCtx({ config: POLICY_CONFIG, request }), {
        applicationName: 'junos-htttp',
      })
    ).rejects.toThrow('application "junos-htttp" does not exist on the device');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('accepts an application set, which the policy match takes as well', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(jsonReply(policiesJson([DENY_APP])))
      .mockResolvedValueOnce(jsonReply(applicationsJson(['junos-ftp'], ['junos-mail'])))
      .mockResolvedValueOnce(textPlainXmlReply(LOAD_SUCCESS));
    const result = await runAction(
      'blockApplication',
      mockCtx({ config: POLICY_CONFIG, request }),
      { applicationName: 'junos-mail' }
    );
    expect(result).toMatchObject({ staged: true, outcome: 'staged' });
  });

  it('refuses before any request when no policy is configured or given', async () => {
    const request = jest.fn();
    await expect(
      runAction('blockApplication', mockCtx({ request }), { applicationName: 'junos-http' })
    ).rejects.toThrow('no deny security policy is set');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('unblockApplication', () => {
  it('stages the delete when the policy matches more than one application', async () => {
    const twoApps = { ...DENY_APP, match: { application: ['junos-ftp', 'junos-http'] } };
    const ctx = mockCtx({ config: POLICY_CONFIG, request: lookupThenWrite([twoApps]) });
    const result = await runAction('unblockApplication', ctx, { applicationName: 'junos-http' });
    expect(result.statements).toEqual([
      'delete security policies from-zone trust to-zone untrust policy SOAR-BLOCK-APP match application junos-http',
    ]);
    expect(result.applications).toEqual(['junos-ftp']);
  });

  it('refuses to remove the only application the policy matches', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([DENY_APP])));
    await expect(
      runAction('unblockApplication', mockCtx({ config: POLICY_CONFIG, request }), {
        applicationName: 'junos-ftp',
      })
    ).rejects.toThrow('is the only application security policy "SOAR-BLOCK-APP" matches');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('succeeds without staging anything when the application is not matched', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([DENY_APP])));
    const result = await runAction(
      'unblockApplication',
      mockCtx({ config: POLICY_CONFIG, request }),
      { applicationName: 'junos-telnet' }
    );
    expect(result).toMatchObject({ staged: false, outcome: 'alreadyAbsent' });
  });
});

describe('disableSecurityPolicy and enableSecurityPolicy', () => {
  const target = { policyName: 'SOAR-TEST-POLICY', fromZone: 'trust', toZone: 'untrust' };

  it('stages the deactivate statement as one full path on one line', async () => {
    const ctx = mockCtx({ request: lookupThenWrite([TEST_POLICY]) });
    const result = await runAction('disableSecurityPolicy', ctx, target);
    expect(result.statements).toEqual([
      'deactivate security policies from-zone trust to-zone untrust policy SOAR-TEST-POLICY',
    ]);
    expect(result).toMatchObject({ staged: true, outcome: 'staged', committed: false });
  });

  it('succeeds without staging anything when the policy is already inactive', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(
        jsonReply(policiesJson([{ '@': { inactive: true }, ...TEST_POLICY }]))
      );
    const result = await runAction('disableSecurityPolicy', mockCtx({ request }), target);
    expect(result).toMatchObject({
      staged: false,
      outcome: 'alreadyInactive',
      statements: [],
      committed: false,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stages the activate statement for a suspended policy', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValueOnce(
          jsonReply(policiesJson([{ '@': { inactive: true }, ...TEST_POLICY }]))
        )
        .mockResolvedValueOnce(textPlainXmlReply(LOAD_SUCCESS)),
    });
    const result = await runAction('enableSecurityPolicy', ctx, target);
    expect(result.statements).toEqual([
      'activate security policies from-zone trust to-zone untrust policy SOAR-TEST-POLICY',
    ]);
  });

  it('succeeds without staging anything when the policy is already active', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([TEST_POLICY])));
    const result = await runAction('enableSecurityPolicy', mockCtx({ request }), target);
    expect(result).toMatchObject({
      staged: false,
      outcome: 'alreadyActive',
      statements: [],
      committed: false,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  describe('when the same policy name exists in several zone pairs', () => {
    const inZones = (from: string, to: string, inactive: boolean) => ({
      'from-zone-name': from,
      'to-zone-name': to,
      policy: [inactive ? { '@': { inactive: true }, ...TEST_POLICY } : TEST_POLICY],
    });
    const device = (pairs: Array<Record<string, unknown>>) =>
      jsonReply({ configuration: { security: { policies: { policy: pairs } } } });

    it('acts on the policy of the requested zone pair and on no other', async () => {
      // Every other pair is inactive and the requested one is active, so reading the wrong pair
      // would report alreadyInactive and stage nothing.
      const request = jest
        .fn()
        .mockResolvedValueOnce(
          device([
            inZones('trust', 'trust', true),
            inZones('untrust', 'untrust', true),
            inZones('untrust', 'trust', true),
            inZones('trust', 'untrust', false),
          ])
        )
        .mockResolvedValueOnce(textPlainXmlReply(LOAD_SUCCESS));
      const result = await runAction('disableSecurityPolicy', mockCtx({ request }), target);
      expect(result).toMatchObject({
        staged: true,
        outcome: 'staged',
        policy: { fromZone: 'trust', toZone: 'untrust' },
        statements: [
          'deactivate security policies from-zone trust to-zone untrust policy SOAR-TEST-POLICY',
        ],
      });
    });

    it('refuses a policy that only exists in other zone pairs', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(
          device([
            inZones('trust', 'trust', false),
            inZones('untrust', 'untrust', false),
            inZones('untrust', 'trust', false),
          ])
        );
      await expect(runAction('enableSecurityPolicy', mockCtx({ request }), target)).rejects.toThrow(
        'does not exist from zone "trust" to zone "untrust"'
      );
      expect(request).toHaveBeenCalledTimes(1);
    });
  });
});

describe('a policy that does not deny', () => {
  const PERMIT_POLICY = {
    ...DENY_APP,
    match: { application: ['junos-ftp', 'junos-http'] },
    then: { permit: [null] },
  };

  it.each([
    ['blockApplication', 'junos-https'],
    ['unblockApplication', 'junos-http'],
  ])('%s refuses a permit policy and stages nothing', async (name, applicationName) => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([PERMIT_POLICY])));
    const ctx = mockCtx({ config: POLICY_CONFIG, request });
    await expect(runAction(name, ctx, { applicationName })).rejects.toThrow(
      `Juniper SRX ${name}: security policy "SOAR-BLOCK-APP" from zone "trust" to zone "untrust" has the action permit, not deny or reject`
    );
    // Only the policy lookup was sent: no application read and no configuration write.
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('tells the operator to name a deny policy', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([PERMIT_POLICY])));
    await expect(
      runAction('blockApplication', mockCtx({ config: POLICY_CONFIG, request }), {
        applicationName: 'junos-https',
      })
    ).rejects.toThrow('Name a deny policy');
  });

  it('refuses a policy whose action cannot be read, and accepts reject', async () => {
    const noAction = { name: 'SOAR-BLOCK-APP', match: { application: ['junos-ftp'] } };
    const unreadable = jest.fn().mockResolvedValueOnce(jsonReply(policiesJson([noAction])));
    await expect(
      runAction('blockApplication', mockCtx({ config: POLICY_CONFIG, request: unreadable }), {
        applicationName: 'junos-http',
      })
    ).rejects.toThrow('has no action the connector can read');

    const ctx = mockCtx({
      config: POLICY_CONFIG,
      request: policyAppsThenWrite(
        [{ ...DENY_APP, then: { reject: [null] } }],
        ['junos-ftp', 'junos-http']
      ),
    });
    const result = await runAction('blockApplication', ctx, { applicationName: 'junos-http' });
    expect(result).toMatchObject({ staged: true, outcome: 'staged' });
  });
});

describe('a load the device does not confirm', () => {
  const UNCONFIRMED = '<load-configuration-results></load-configuration-results>';
  const inactiveTest = { '@': { inactive: true }, ...TEST_POLICY };
  const target = { policyName: 'SOAR-TEST-POLICY', fromZone: 'trust', toZone: 'untrust' };

  const cases: Array<[string, Record<string, unknown>, jest.Mock]> = [
    [
      'blockApplication',
      { applicationName: 'junos-http' },
      jest
        .fn()
        .mockResolvedValueOnce(jsonReply(policiesJson([DENY_APP])))
        .mockResolvedValueOnce(jsonReply(applicationsJson(['junos-ftp', 'junos-http'])))
        .mockResolvedValueOnce(textPlainXmlReply(UNCONFIRMED)),
    ],
    [
      'unblockApplication',
      { applicationName: 'junos-http' },
      jest
        .fn()
        .mockResolvedValueOnce(
          jsonReply(
            policiesJson([{ ...DENY_APP, match: { application: ['junos-ftp', 'junos-http'] } }])
          )
        )
        .mockResolvedValueOnce(textPlainXmlReply(UNCONFIRMED)),
    ],
    [
      'disableSecurityPolicy',
      target,
      jest
        .fn()
        .mockResolvedValueOnce(jsonReply(policiesJson([TEST_POLICY])))
        .mockResolvedValueOnce(textPlainXmlReply(UNCONFIRMED)),
    ],
    [
      'enableSecurityPolicy',
      target,
      jest
        .fn()
        .mockResolvedValueOnce(jsonReply(policiesJson([inactiveTest])))
        .mockResolvedValueOnce(textPlainXmlReply(UNCONFIRMED)),
    ],
  ];

  it.each(cases)('%s throws instead of reporting staged', async (name, input, request) => {
    await expect(
      runAction(name, mockCtx({ config: POLICY_CONFIG, request }), input)
    ).rejects.toThrow(
      `Juniper SRX ${name}: the device did not confirm that it loaded the configuration (no load-success in its answer), so nothing is reported as staged. Sent: `
    );
  });
});
