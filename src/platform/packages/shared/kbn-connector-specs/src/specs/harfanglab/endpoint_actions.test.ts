/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { endpointActions } from './endpoint_actions';
import { AGENT_ID, API, GROUP_ID, makeCtx, run } from './test_helpers';

const ENDPOINT_STEP =
  'Not confirmed yet. Read isolation_state with getEndpoint. An endpoint listed in policy_not_allowed is not isolated, because its policy forbids it.';
const RELEASE_STEP = 'Not confirmed yet. Read isolation_state with getEndpoint.';
const GROUP_STEP =
  'Not confirmed yet. This connector cannot list the endpoints of a group: check them in HarfangLab, or read isolation_state with getEndpoint for the endpoints you know.';

describe('HarfangLab EDR endpoint actions', () => {
  it('lets agents read endpoints, and keeps every isolation change for workflows', () => {
    expect(
      Object.entries(endpointActions).map(([name, { isTool, scope }]) => [name, isTool, scope])
    ).toEqual([
      ['searchEndpoints', true, 'read'],
      ['getEndpoint', true, 'read'],
      ['isolateEndpoint', false, 'destroy'],
      ['deisolateEndpoint', false, 'destroy'],
      ['isolateGroup', false, 'destroy'],
      ['deisolateGroup', false, 'destroy'],
    ]);
  });

  it('asks for the short record when it searches endpoints', async () => {
    const page = { count: 0, next: null, previous: null, results: [] };
    const { ctx, calls } = makeCtx(() => page);
    await expect(
      run(endpointActions, 'searchEndpoints', ctx, { ipAddress: '203.0.113.10', threatId: 12 })
    ).resolves.toEqual(page);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/endpoint/Agent/`,
        params: {
          hostname: undefined,
          ipaddress: '203.0.113.10',
          threat_id: 12,
          ordering: 'firstseen',
          limit: 20,
          offset: 0,
          fields:
            'id,hostname,domainname,ipaddress,external_ipaddress,ostype,osproducttype,osversion,version,status,firstseen,lastseen,isolation_state',
        },
      }),
    ]);
  });

  it('returns the full endpoint record', async () => {
    const record = { id: AGENT_ID, isolation_state: true, groups: [] };
    const { ctx, calls } = makeCtx(() => record);
    await expect(run(endpointActions, 'getEndpoint', ctx, { agentId: AGENT_ID })).resolves.toEqual(
      record
    );
    expect(calls).toEqual([
      expect.objectContaining({ method: 'GET', url: `${API}/endpoint/Agent/${AGENT_ID}/` }),
    ]);
  });

  it.each([
    [
      'isolateEndpoint',
      { agentId: AGENT_ID },
      `/endpoint/Agent/${AGENT_ID}/isolate/`,
      ENDPOINT_STEP,
    ],
    [
      'deisolateEndpoint',
      { agentId: AGENT_ID },
      `/endpoint/Agent/${AGENT_ID}/deisolate/`,
      RELEASE_STEP,
    ],
    ['isolateGroup', { groupId: GROUP_ID }, `/endpoint/Group/${GROUP_ID}/isolation/`, GROUP_STEP],
    [
      'deisolateGroup',
      { groupId: GROUP_ID },
      `/endpoint/Group/${GROUP_ID}/deisolation/`,
      GROUP_STEP,
    ],
  ])('%s sends one request with an empty JSON body', async (name, input, path, nextStep) => {
    const { ctx, calls } = makeCtx(() => ({ requested: ['x'], unrequested: [] }));
    await expect(run(endpointActions, name, ctx, input)).resolves.toEqual({
      requested: ['x'],
      unrequested: [],
      nextStep,
    });
    expect(calls).toEqual([
      expect.objectContaining({ method: 'POST', url: `${API}${path}`, data: {} }),
    ]);
  });

  it('shows an isolation the policy forbids', async () => {
    const { ctx } = makeCtx(() => ({ requested: [], policy_not_allowed: [AGENT_ID] }));
    const result = await run(endpointActions, 'isolateEndpoint', ctx, { agentId: AGENT_ID });
    expect(result).toMatchObject({ requested: [], policy_not_allowed: [AGENT_ID] });
    expect(result.nextStep).toContain('policy_not_allowed');
    expect(result).not.toHaveProperty('isolated');
  });
});
