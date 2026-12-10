/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, DEVICE_ID, httpError, mockClient, ok, parse, run, sent } from './test_helpers';

const TASK_ID = '4294969664';

describe('listDevices, listDeployableDevices and getPendingChanges', () => {
  it('lists managed devices, one page', async () => {
    mockClient.request.mockResolvedValue(
      ok({
        items: [{ id: DEVICE_ID, name: 'ftd-1', links: {} }],
        paging: { count: 1 },
      })
    );
    const result = await run('listDevices', { offset: 25, limit: 25 });
    expect(sent()).toMatchObject({
      url: `${API}/devices/devicerecords`,
      params: { offset: 25, limit: 25 },
    });
    expect(result).toEqual({
      items: [{ id: DEVICE_ID, name: 'ftd-1' }],
      paging: { offset: null, limit: null, count: 1, pages: null },
    });
  });

  it('returns an empty list when nothing is staged', async () => {
    mockClient.request.mockResolvedValue(ok({ paging: { count: 0 } }));
    const result = await run('listDeployableDevices', {
      expanded: true,
      groupDependency: true,
    });
    expect(sent()).toMatchObject({
      url: `${API}/deployment/deployabledevices`,
      params: { expanded: true, groupDependency: true },
    });
    expect(result).toMatchObject({ items: [] });
  });

  it('reads the pending changes of a device with the filter', async () => {
    mockClient.request.mockResolvedValue(ok({ items: [] }));
    const result = await run('getPendingChanges', {
      deviceId: DEVICE_ID,
      expanded: true,
      filter: 'entityType:NetworkObject',
    });
    expect(sent()).toMatchObject({
      url: `${API}/deployment/deployabledevices/${DEVICE_ID}/pendingchanges`,
      params: { expanded: true, filter: 'entityType:NetworkObject' },
    });
    expect(result).toMatchObject({ deviceId: DEVICE_ID, items: [] });
  });
});

describe('deployToDevices and getDeploymentStatus', () => {
  it('posts a deployment request with forceDeploy and ignoreWarning false by default', async () => {
    mockClient.request.mockResolvedValue(
      ok({
        type: 'DeploymentRequest',
        version: '1701234567890',
        deviceList: [DEVICE_ID],
        metadata: { task: { id: TASK_ID, status: 'Deploying' } },
      })
    );
    const result = await run('deployToDevices', {
      deviceIds: [DEVICE_ID],
      version: '1701234567890',
      deploymentNote: 'Block from SOAR',
    });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${API}/deployment/deploymentrequests`,
      data: {
        type: 'DeploymentRequest',
        version: '1701234567890',
        deviceList: [DEVICE_ID],
        forceDeploy: false,
        ignoreWarning: false,
        deploymentNote: 'Block from SOAR',
      },
    });
    expect(result).toMatchObject({ metadata: { task: { id: TASK_ID } } });
  });

  it('caps one deployment at 50 devices and needs at least one', () => {
    const ids = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `1d2c3b4a-5f6e-4d7c-8b9a-${String(i).padStart(12, '0')}`
      );
    expect(parse('deployToDevices', { deviceIds: ids(50), version: '1' }).success).toBe(true);
    expect(parse('deployToDevices', { deviceIds: ids(51), version: '1' }).success).toBe(false);
    expect(parse('deployToDevices', { deviceIds: [], version: '1' }).success).toBe(false);
    expect(parse('deployToDevices', { deviceIds: [DEVICE_ID], version: ' ' }).success).toBe(false);
  });

  it('throws a stale-version 400 and never repeats the deployment', async () => {
    mockClient.request.mockRejectedValue(httpError(400));
    await expect(
      run('deployToDevices', { deviceIds: [DEVICE_ID], version: '1' })
    ).rejects.toMatchObject({ response: { status: 400 } });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('returns the task status text unchanged', async () => {
    mockClient.request.mockResolvedValue(
      ok({
        id: TASK_ID,
        taskType: 'DEVICE_DEPLOYMENT',
        status: 'SOME_NEW_STATE',
        message: 'm',
        links: {},
      })
    );
    const result = await run('getDeploymentStatus', { taskId: TASK_ID });
    expect(sent().url).toBe(`${API}/job/taskstatuses/${TASK_ID}`);
    expect(result).toEqual({
      id: TASK_ID,
      taskType: 'DEVICE_DEPLOYMENT',
      status: 'SOME_NEW_STATE',
      message: 'm',
    });
  });

  it.each(['4294969664', '005056B9-1A2B-0ed3-0000-004294967333'])(
    'accepts the task id %s',
    (taskId) => {
      expect(parse('getDeploymentStatus', { taskId }).success).toBe(true);
    }
  );

  it.each(['', '../devices', '4294969664?x=1', 'a'.repeat(65)])(
    'rejects the task id %j',
    (taskId) => {
      expect(parse('getDeploymentStatus', { taskId }).success).toBe(false);
    }
  );
});
