/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { detectionActions } from './detection_actions';
import { endpointActions } from './endpoint_actions';
import { HarfangLab } from './harfanglab';
import { investigationActions } from './investigation_actions';
import { iocActions } from './ioc_actions';
import { API, httpError, makeCtx } from './test_helpers';

describe('HarfangLab EDR connector spec', () => {
  it('declares its identity and auth', () => {
    expect(HarfangLab.metadata).toMatchObject({
      id: '.harfanglab',
      displayName: 'HarfangLab EDR',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(HarfangLab.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header_with_tls' }),
    ]);
    expect(HarfangLab.validateUrls).toEqual({ fields: ['url'] });
    expect(HarfangLab.schema?.shape.url.meta()).toMatchObject({ validate: { allowedHosts: true } });
  });

  it.each([
    ['endpoint', endpointActions],
    ['alert and threat', detectionActions],
    ['telemetry and job', investigationActions],
    ['indicator', iocActions],
  ])('offers the %s actions', (_, actions) => {
    expect(Object.keys(HarfangLab.actions)).toEqual(expect.arrayContaining(Object.keys(actions)));
  });

  it('has 18 actions and tells agents only about the ones they can call', () => {
    const actions = Object.entries(HarfangLab.actions);
    expect(actions).toHaveLength(18);
    const hidden = actions.filter(([, action]) => !action.isTool).map(([name]) => name);
    expect(hidden).toEqual([
      'isolateEndpoint',
      'deisolateEndpoint',
      'isolateGroup',
      'deisolateGroup',
      'downloadFile',
      'createIoc',
    ]);
    expect(hidden.filter((name) => HarfangLab.skill?.includes(name))).toEqual([]);
    expect(HarfangLab.actions.isolateEndpoint.description).toContain('policy_not_allowed');
  });

  it('tells agents to ask the user before a change of every alert', () => {
    // Agent Builder asks for no confirmation when an agent calls the connector, and an agent can
    // get this description without the skill.
    expect(HarfangLab.actions.updateThreatStatus.description).toContain(
      'Ask the user before you set updateAlerts to true.'
    );
  });

  it('tells agents not to repeat a comment after an error', () => {
    // On a status of 500 or more, Agent Builder tells the agent to retry.
    expect(HarfangLab.actions.addThreatComment.description).toContain('do not send it again');
  });

  it.each([
    ['https://edr.example.com', true],
    ['https://edr.example.com:8443', true],
    ['http://edr.example.com', false],
    ['edr.example.com', false],
  ])('checks the manager URL %s', (url, accepted) => {
    expect(HarfangLab.schema?.safeParse({ url }).success).toBe(accepted);
  });

  it('tests the connection by reading one endpoint', async () => {
    const { ctx, calls } = makeCtx(() => ({ count: 0, results: [] }));
    await expect(HarfangLab.test?.handler(ctx)).resolves.toEqual({});
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/endpoint/Agent/`,
        params: { limit: 1, fields: 'id' },
      }),
    ]);
  });

  it('fails the connection test when the token is refused', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(401, { detail: 'Invalid token.' });
    });
    await expect(HarfangLab.test?.handler(ctx)).rejects.toThrow('Invalid token.');
  });
});
