/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  expectInputs,
  loadReply,
  mockCtx,
  runAction,
  sentBodies,
  xmlReply,
  xnmError,
} from './test_helpers';

const POLICY = 'security policies from-zone trust to-zone untrust policy SOAR-BLOCK-APP';
const load = (statement: string) =>
  `<load-configuration action="set" format="text"><configuration-set>${statement}</configuration-set></load-configuration>`;
const settings = { denyPolicyName: 'SOAR-BLOCK-APP', fromZone: 'trust', toZone: 'untrust' };

describe('application actions', () => {
  it.each([
    ['blockApplication', `set ${POLICY} match application junos-http`],
    ['unblockApplication', `delete ${POLICY} match application junos-http`],
  ])('%s stages one statement on the configured deny policy', async (name, statement) => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(loadReply()), config: settings });
    const result = await runAction(name, ctx, { applicationName: 'junos-http' });
    expect(sentBodies(ctx)).toEqual([load(statement)]);
    expect(result).toEqual({
      policy: { name: 'SOAR-BLOCK-APP', fromZone: 'trust', toZone: 'untrust' },
      statements: [statement],
      warnings: [],
    });
  });

  it('uses the policy and zones named in the call over the settings', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(loadReply()), config: settings });
    await runAction('blockApplication', ctx, {
      applicationName: 'junos-ftp',
      policyName: 'OTHER',
      fromZone: 'dmz',
      toZone: 'untrust',
    });
    expect(sentBodies(ctx)).toEqual([
      load(
        'set security policies from-zone dmz to-zone untrust policy OTHER match application junos-ftp'
      ),
    ]);
  });

  it('refuses before any request when no deny policy is configured or named', async () => {
    const ctx = mockCtx();
    await expect(
      runAction('blockApplication', ctx, { applicationName: 'junos-http' })
    ).rejects.toThrow('Set it in the connector settings (denyPolicyName) or in the call.');
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('refuses a name that is not a Junos name', () => {
    expectInputs('blockApplication', [
      [{ applicationName: 'junos-http' }, true],
      [{ applicationName: 'junos http' }, false],
      [{ applicationName: 'a'.repeat(64) }, false],
    ]);
  });
});

describe('policy state actions', () => {
  const target = { policyName: 'allow-web', fromZone: 'trust', toZone: 'untrust' };

  it.each([
    ['disableSecurityPolicy', 'deactivate'],
    ['enableSecurityPolicy', 'activate'],
  ])('%s stages one %s statement', async (name, verb) => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(loadReply()) });
    await runAction(name, ctx, target);
    expect(sentBodies(ctx)).toEqual([
      load(`${verb} security policies from-zone trust to-zone untrust policy allow-web`),
    ]);
  });

  it('needs the policy name and both zones', () => {
    expectInputs('disableSecurityPolicy', [
      [target, true],
      [{ policyName: 'allow-web', fromZone: 'trust' }, false],
    ]);
  });

  it('fails with the device error when the load is refused', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            `<load-configuration-results>${xnmError('syntax error')}<load-success/></load-configuration-results>`
          )
        ),
    });
    await expect(runAction('enableSecurityPolicy', ctx, target)).rejects.toThrow('syntax error');
  });
});
