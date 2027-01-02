/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isPlainObject, omit } from 'lodash';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { confirmed, esetRequest } from './client';
import {
  DeviceInputSchema,
  DeviceTaskInputSchema,
  IsolateDevicesInputSchema,
  ListTaskRunsInputSchema,
  PageInputSchema,
  SearchDevicesInputSchema,
} from './types';
import type {
  DeviceInput,
  DeviceTaskInput,
  IsolateDevicesInput,
  ListTaskRunsInput,
  PageInput,
  SearchDevicesInput,
} from './types';

const TASKS_PATH = '/v1/device_tasks';

interface Task {
  displayName: string;
  action: { name: string; params?: Record<string, unknown> };
}

/** Creates one task for the devices. ESET then keeps the runs of each device, with their status. */
const createTask = (
  ctx: ActionContext,
  { displayName, action }: Task,
  { deviceUuids, expireTime, description, responseId }: DeviceTaskInput
) =>
  esetRequest(
    ctx,
    {
      method: 'POST',
      service: 'automation',
      path: TASKS_PATH,
      data: {
        task: {
          displayName,
          description,
          targets: { devicesUuids: deviceUuids },
          triggers: [{ manual: { expireTime } }],
          action,
        },
      },
      responseId,
    },
    confirmed('task')
  );

// An agent can get the description of an action without the skill.
const FOLLOW_TASK =
  'Returns task.uuid, which does not prove the result: read the status of each device with listTaskRuns. When the result holds pending, run it again with the same inputs, the same expireTime and responseId. Without responseId, a second call can create a second task.';

export const deviceActions: ConnectorSpec['actions'] = {
  searchDevices: {
    isTool: true,
    scope: 'read',
    description:
      'Search the managed devices by exact name, host name, IP address or status, or list them all without a filter. No wildcard. Returns devices, which can be missing when nothing matches, and nextPageToken when there is another page. A device does not say whether it is isolated.',
    input: SearchDevicesInputSchema,
    handler: async (ctx, { responseId, ...params }: SearchDevicesInput) =>
      esetRequest<{ devices?: object[] }>(
        ctx,
        { method: 'GET', service: 'device-management', path: '/v1/devices', params, responseId },
        // The identity token of a device must not reach an agent or a workflow log. ESET can leave
        // out an empty list.
        (page) =>
          page.devices
            ? { ...page, devices: page.devices.map((device) => omit(device, 'deviceToken')) }
            : page
      ),
  },

  getDevice: {
    isTool: true,
    scope: 'read',
    description:
      'Get one device: name, operating system, group, IP addresses, last synchronization, number of problems, security products (from ESET or not) and hardware. It does not say whether the device is isolated: read the isolation task with listTaskRuns.',
    input: DeviceInputSchema,
    handler: async (ctx, { deviceUuid, responseId }: DeviceInput) =>
      esetRequest(
        ctx,
        {
          method: 'GET',
          service: 'device-management',
          path: `/v1/devices/${encodeURIComponent(deviceUuid)}`,
          responseId,
        },
        // Only an object: omit() would turn a text into one field for each character.
        (answer) => (isPlainObject(answer) ? omit(answer as object, 'device.deviceToken') : answer)
      ),
  },

  listDeviceGroups: {
    isTool: true,
    scope: 'read',
    description:
      'List the device groups, with their uuid, displayName and parentGroupUuid. Returns deviceGroups and, when there is another page, nextPageToken.',
    input: PageInputSchema,
    handler: async (ctx, { responseId, ...params }: PageInput) =>
      esetRequest(ctx, {
        method: 'GET',
        service: 'device-management',
        path: '/v1/device_groups',
        params,
        responseId,
      }),
  },

  isolateDevices: {
    isTool: false,
    scope: 'destroy',
    description: `Create a task that isolates devices from the network. An isolated device stays isolated until endDeviceIsolation. expireTime is only the last moment when the isolation can start: a device that has not received the task by then is not isolated, so choose a time close to now, for example in a few hours. ${FOLLOW_TASK}`,
    input: IsolateDevicesInputSchema,
    handler: async (ctx, input: IsolateDevicesInput) =>
      createTask(
        ctx,
        { displayName: 'Elastic: isolate devices', action: { name: 'StartNetworkIsolation' } },
        input
      ),
  },

  endDeviceIsolation: {
    isTool: false,
    scope: 'destroy',
    description: `Create a task that ends the network isolation of devices. Without expireTime, the task waits for a device that is offline. With it, a device that comes back later stays isolated. ${FOLLOW_TASK}`,
    input: DeviceTaskInputSchema,
    handler: async (ctx, input: DeviceTaskInput) =>
      createTask(
        ctx,
        { displayName: 'Elastic: end device isolation', action: { name: 'EndNetworkIsolation' } },
        input
      ),
  },

  scanDevices: {
    isTool: true,
    scope: 'write',
    description: `Create a task that scans the whole computer, which takes a long time. It runs without cleaning, so it does not delete infected files or move them to quarantine. ${FOLLOW_TASK}`,
    input: DeviceTaskInputSchema,
    handler: async (ctx, input: DeviceTaskInput) =>
      createTask(
        ctx,
        {
          displayName: 'Elastic: scan devices',
          action: {
            name: 'OnDemandScan',
            params: {
              '@type': 'type.googleapis.com/Era.Common.DataDefinition.Task.ESS.OnDemandScan',
              // An agent can start a scan, so it must not remove a file. The profile Smart cleans
              // the files automatically.
              scanProfile: 'InDepth',
              customProfileName: '',
              scanTargets: ['eset://AllTargets'],
              cleaningEnabled: false,
            },
          },
        },
        input
      ),
  },

  listTaskRuns: {
    isTool: true,
    scope: 'read',
    description:
      'List the runs of one task, with the status of each device: TASK_RUN_STATUS_QUEUED (the device has not started it), TASK_RUN_STATUS_RUNNING, TASK_RUN_STATUS_FINISHED (it succeeded), TASK_RUN_STATUS_FAILED or TASK_RUN_STATUS_SUPPRESSED (ESET did not run it). Returns taskRuns and, when there is another page, nextPageToken. An empty list does not mean that the task is done.',
    input: ListTaskRunsInputSchema,
    handler: async (ctx, { taskUuid, responseId, ...params }: ListTaskRunsInput) =>
      esetRequest(ctx, {
        method: 'GET',
        service: 'automation',
        path: `${TASKS_PATH}/${encodeURIComponent(taskUuid)}/runs`,
        params,
        responseId,
      }),
  },
};
