/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { deviceActions } from './device_actions';
import {
  AUTOMATION_API,
  DEVICE,
  DEVICE_UUID,
  DEVICES_API,
  EXPIRE_TIME,
  makeCtx,
  makeRawCtx,
  PENDING_RESPONSE,
  RESPONSE_ID,
  run,
  SIGN_IN_PAGE,
  TASK_CREATED,
  TASK_UUID,
} from './test_helpers';

const deviceUuids = [DEVICE_UUID];

describe('ESET PROTECT device actions', () => {
  it.each([
    ['searchDevices', {}, `${DEVICES_API}/v1/devices?pageSize=20`],
    [
      'searchDevices',
      {
        displayNames: ['Hugo', 'Boss'],
        systemHostnames: ['DESKTOP-ABC123'],
        primaryLocalIpAddresses: ['192.168.1.10'],
        functionalityStatus: 'DEVICE_FUNCTIONALITY_STATUS_ATTENTION_REQUIRED',
        pageSize: 5,
        pageToken: 'next',
      },
      `${DEVICES_API}/v1/devices?displayNames=Hugo&displayNames=Boss&systemHostnames=DESKTOP-ABC123&primaryLocalIpAddresses=192.168.1.10&functionalityStatus=DEVICE_FUNCTIONALITY_STATUS_ATTENTION_REQUIRED&pageSize=5&pageToken=next`,
    ],
    ['getDevice', { deviceUuid: DEVICE_UUID }, `${DEVICES_API}/v1/devices/${DEVICE_UUID}`],
    [
      'listDeviceGroups',
      { pageSize: 100, pageToken: 'next' },
      `${DEVICES_API}/v1/device_groups?pageSize=100&pageToken=next`,
    ],
    [
      'listTaskRuns',
      { taskUuid: TASK_UUID },
      `${AUTOMATION_API}/v1/device_tasks/${TASK_UUID}/runs?pageSize=20`,
    ],
    [
      'listTaskRuns',
      { taskUuid: TASK_UUID, deviceUuid: DEVICE_UUID, listOnlyLastRuns: true, pageToken: 'next' },
      `${AUTOMATION_API}/v1/device_tasks/${TASK_UUID}/runs?deviceUuid=${DEVICE_UUID}&listOnlyLastRuns=true&pageSize=20&pageToken=next`,
    ],
  ])('reads with %s %j', async (name, input, url) => {
    const answer = { nextPageToken: 'next' };
    const { ctx, calls } = makeCtx(() => answer);
    await expect(run(deviceActions, name, ctx, input)).resolves.toEqual(answer);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    expect(axios.getUri(calls[0])).toBe(url);
  });

  it.each([
    ['searchDevices', {}],
    ['getDevice', { deviceUuid: DEVICE_UUID }],
    ['listDeviceGroups', {}],
    ['listTaskRuns', { taskUuid: TASK_UUID }],
  ])('reads the pending result of %s', async (name, input) => {
    const { ctx, calls } = makeCtx();
    await run(deviceActions, name, ctx, { ...input, responseId: RESPONSE_ID });
    expect(calls[0].headers).toEqual({ 'response-id': RESPONSE_ID });
    expect(axios.getUri(calls[0])).not.toContain(RESPONSE_ID);
  });

  it('removes the identity token of the devices', async () => {
    const device = { ...DEVICE, deviceToken: 'some-token' };
    const list = makeCtx(() => ({ devices: [device], nextPageToken: 'next' }));
    await expect(run(deviceActions, 'searchDevices', list.ctx, {})).resolves.toEqual({
      devices: [DEVICE],
      nextPageToken: 'next',
    });
    const one = makeCtx(() => ({ device }));
    await expect(
      run(deviceActions, 'getDevice', one.ctx, { deviceUuid: DEVICE_UUID })
    ).resolves.toEqual({
      device: DEVICE,
    });
  });

  // Each character of a page must not become a field of the result.
  it.each([
    ['searchDevices', SIGN_IN_PAGE],
    ['searchDevices', ''],
    ['getDevice', SIGN_IN_PAGE],
    ['getDevice', ''],
  ])('%s returns %j unchanged', async (name, answer) => {
    const { ctx } = makeCtx(() => answer);
    const input = name === 'getDevice' ? { deviceUuid: DEVICE_UUID } : {};
    await expect(run(deviceActions, name, ctx, input)).resolves.toBe(answer);
  });

  it.each([
    [
      'isolateDevices',
      { expireTime: EXPIRE_TIME },
      {
        displayName: 'Elastic: isolate devices',
        description: '',
        targets: { devicesUuids: deviceUuids },
        triggers: [{ manual: { expireTime: EXPIRE_TIME } }],
        action: { name: 'StartNetworkIsolation' },
      },
    ],
    [
      'endDeviceIsolation',
      { description: 'Case 42' },
      {
        displayName: 'Elastic: end device isolation',
        description: 'Case 42',
        targets: { devicesUuids: deviceUuids },
        triggers: [{ manual: {} }],
        action: { name: 'EndNetworkIsolation' },
      },
    ],
    [
      'scanDevices',
      { expireTime: EXPIRE_TIME },
      {
        displayName: 'Elastic: scan devices',
        description: '',
        targets: { devicesUuids: deviceUuids },
        triggers: [{ manual: { expireTime: EXPIRE_TIME } }],
        action: {
          name: 'OnDemandScan',
          params: {
            '@type': 'type.googleapis.com/Era.Common.DataDefinition.Task.ESS.OnDemandScan',
            scanProfile: 'InDepth',
            customProfileName: '',
            scanTargets: ['eset://AllTargets'],
            cleaningEnabled: false,
          },
        },
      },
    ],
  ])('creates a task with %s', async (name, input, task) => {
    const { ctx, calls } = makeCtx(() => TASK_CREATED);
    await expect(run(deviceActions, name, ctx, { deviceUuids, ...input })).resolves.toEqual(
      TASK_CREATED
    );
    expect(calls).toEqual([
      expect.objectContaining({ method: 'POST', url: `${AUTOMATION_API}/v1/device_tasks` }),
    ]);
    // The body as JSON, the way ESET receives it.
    expect(JSON.parse(JSON.stringify(calls[0].data))).toEqual({ task });
  });

  // An agent can start a scan, and Agent Builder asks for no confirmation.
  it('refuses to clean the files of a scan', async () => {
    const { ctx, calls } = makeCtx(() => TASK_CREATED);
    await expect(
      run(deviceActions, 'scanDevices', ctx, { deviceUuids, cleaningEnabled: true })
    ).rejects.toThrow('Unrecognized key');
    expect(calls).toEqual([]);
  });

  describe.each(['isolateDevices', 'endDeviceIsolation', 'scanDevices'])('%s', (name) => {
    const input = { deviceUuids, expireTime: EXPIRE_TIME };

    it('returns the response ID of a pending task, then sends the same task with it', async () => {
      const { ctx, calls } = makeRawCtx(() => PENDING_RESPONSE);
      await expect(run(deviceActions, name, ctx, input)).resolves.toEqual({
        pending: true,
        responseId: RESPONSE_ID,
      });
      await run(deviceActions, name, ctx, { ...input, responseId: RESPONSE_ID });
      expect(calls[1].data).toEqual(calls[0].data);
      expect(calls[1].headers).toEqual({ 'response-id': RESPONSE_ID });
    });

    it('fails when a page answers in place of ESET', async () => {
      const { ctx } = makeCtx(() => SIGN_IN_PAGE);
      await expect(run(deviceActions, name, ctx, input)).rejects.toThrow(
        'ESET answered without task.uuid'
      );
    });
  });
});
