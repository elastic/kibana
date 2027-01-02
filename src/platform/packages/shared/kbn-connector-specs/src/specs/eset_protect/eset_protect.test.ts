/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { EsetProtect } from './eset_protect';
import {
  DEVICE,
  DEVICES_API,
  httpError,
  makeCtx,
  makeRawCtx,
  PENDING_RESPONSE,
  TOKEN_URL,
} from './test_helpers';

describe('ESET PROTECT connector spec', () => {
  it('declares its identity', () => {
    expect(EsetProtect.metadata).toMatchObject({
      id: '.eset_protect',
      displayName: 'ESET PROTECT',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  // The scope says what an action changes. An agent can call the actions with isTool.
  it('has the expected actions, scopes and tools', () => {
    expect(
      Object.entries(EsetProtect.actions).map(([name, { scope, isTool }]) => [name, scope, isTool])
    ).toEqual([
      ['searchDevices', 'read', true],
      ['getDevice', 'read', true],
      ['listDeviceGroups', 'read', true],
      ['isolateDevices', 'destroy', false],
      ['endDeviceIsolation', 'destroy', false],
      ['scanDevices', 'write', true],
      ['listTaskRuns', 'read', true],
      ['blockHash', 'write', false],
      ['listBlockedHashes', 'read', true],
      ['unblockHash', 'destroy', false],
      ['listIncidents', 'read', true],
      ['getIncident', 'read', true],
      ['listIncidentIndicators', 'read', true],
    ]);
  });

  it('names no action in the skill that agents cannot call', () => {
    const hidden = Object.entries(EsetProtect.actions).filter(([, { isTool }]) => !isTool);
    expect(hidden.filter(([name]) => EsetProtect.skill?.includes(name))).toEqual([]);
  });

  it.each([
    ['getDevice', 'does not say whether the device is isolated'],
    ['isolateDevices', 'does not prove the result'],
    ['isolateDevices', 'stays isolated until endDeviceIsolation'],
    ['endDeviceIsolation', 'Without responseId, a second call can create a second task.'],
    ['scanDevices', 'does not delete infected files or move them to quarantine'],
    ['blockHash', 'Never block a file of the operating system.'],
    ['blockHash', 'check that blockingScopes holds the device or group you asked for'],
    ['unblockHash', 'does not prove the result'],
    ['unblockHash', 'expect the file to run again in all its blockingScopes'],
    ['listIncidents', 'read affectedAssets with getIncident'],
    ['listIncidentIndicators', 'can be missing'],
  ])('warns in the description of %s', (name, warning) => {
    // An agent can get this description without the skill.
    expect(EsetProtect.actions[name].description).toContain(warning);
  });

  it('has the five regions, with eu by default', () => {
    const { schema } = EsetProtect;
    expect(schema?.parse({})).toEqual({ region: 'eu' });
    expect(
      ['eu', 'de', 'us', 'jpn', 'ca', 'jp'].map((region) => schema?.safeParse({ region }).success)
    ).toEqual([true, true, true, true, true, false]);
  });

  describe('authentication', () => {
    const [authType] = EsetProtect.auth?.types ?? [];
    const { schema } = getSchemaForAuthType(authType);
    const secrets = { authType: 'oauth_password', username: 'api@example.com', password: 'secret' };

    it('accepts a username, a password and a token URL of ESET', () => {
      expect(schema.parse({ ...secrets, tokenUrl: TOKEN_URL })).toMatchObject({
        ...secrets,
        tokenUrl: TOKEN_URL,
      });
    });

    it.each([undefined, ''])('asks for the token URL with %j', (tokenUrl) => {
      expect(schema.safeParse({ ...secrets, tokenUrl }).success).toBe(false);
    });

    it.each([
      'https://example.com/oauth/token',
      'https://jp.business-account.iam.eset.systems/oauth/token',
    ])('refuses the token URL %j', (tokenUrl) => {
      expect(schema.safeParse({ ...secrets, tokenUrl }).error?.issues[0].message).toBe(
        'Use the token URL of an ESET PROTECT region: https://eu.business-account.iam.eset.systems/oauth/token, or the same address with de, us, jpn or ca in place of eu.'
      );
    });
  });

  it.each([
    ['an answer', { status: 200, data: { devices: [DEVICE] }, headers: {} }],
    ['a pending answer', PENDING_RESPONSE],
  ])('tests the connection with one read and accepts %s', async (_, response) => {
    const { ctx, calls } = makeRawCtx(() => response);
    await expect(EsetProtect.test?.handler(ctx)).resolves.toEqual({});
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${DEVICES_API}/v1/devices`,
        params: { pageSize: 1 },
      }),
    ]);
  });

  it('fails the connection test when ESET refuses it', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(403);
    });
    await expect(EsetProtect.test?.handler(ctx)).rejects.toThrow('403');
  });
});
