/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { MultiStatus } from './client';
import { itemOf, withSecureRequest } from './client';
import {
  DeviceInputSchema,
  IsolateDeviceInputSchema,
  ListDevicesInputSchema,
  ListResponseActionsInputSchema,
  PROCESS_LISTS,
  TerminateProcessInputSchema,
} from './types';
import type {
  DeviceInput,
  IsolateDeviceInput,
  ListDevicesInput,
  ListResponseActionsInput,
  TerminateProcessInput,
} from './types';

const OPERATIONS_PATH = '/devices/v1/operations';

/** Asks for an operation on one device. An accepted request has the status 202. */
const requestOperation = async (
  ctx: ActionContext,
  deviceId: string,
  operation: { operation: string; parameters?: { message: string } }
) => {
  const answer = await withSecureRequest<MultiStatus>(ctx, {
    method: 'POST',
    path: OPERATIONS_PATH,
    data: { targets: [deviceId], ...operation },
    expectedStatus: 207,
  });
  return itemOf(answer, 202);
};

export const deviceActions: ConnectorSpec['actions'] = {
  listDevices: {
    isTool: true,
    scope: 'read',
    description:
      'List devices, or read one with deviceId. Returns items and, when there is another page, nextAnchor. Without state, WithSecure returns active devices only. name is the exact name, not a part of it. With deviceId, WithSecure ignores every other filter, organizationId and state included: check company.id in the result. protectionStatus is isolated when the device is isolated. It shows only the most severe issue, so another value does not prove that the device is not isolated.',
    input: ListDevicesInputSchema,
    handler: async (ctx, input: ListDevicesInput) => {
      const page = await withSecureRequest<{ items?: object[] }>(ctx, {
        method: 'GET',
        path: '/devices/v1/devices',
        params: { ...input },
      });
      if (!page.items) {
        throw new Error(
          'WithSecure did not return the list of devices. Check whether a proxy answered instead.'
        );
      }
      // The license key of the customer must not reach an agent or a workflow log.
      return { ...page, items: page.items.map((device) => omit(device, 'subscription.key')) };
    },
  },

  listDeviceOperations: {
    isTool: true,
    scope: 'read',
    description:
      'List the operations requested on one device, such as an isolation, a release or a scan. The id of each one is the operationId that the request returned, and operationName says what was asked, for example isolateFromNetwork. The status is pending or ongoing until the operation is done, then finished, failed, internalError or unknownError. An empty list does not mean that nothing is pending or that an operation is finished: WithSecure returns it for every device that is not active, and removes a pending operation after its expirationTimestamp.',
    input: DeviceInputSchema,
    handler: async (ctx, { deviceId }: DeviceInput) =>
      withSecureRequest(ctx, { method: 'GET', path: OPERATIONS_PATH, params: { deviceId } }),
  },

  isolateDevice: {
    isTool: false,
    scope: 'destroy',
    description:
      'Ask to isolate one computer from the network. The computer must be active. An answer without error means that WithSecure created the request, not that the computer is isolated. Returns the operationId of the request: follow it with listDeviceOperations, then confirm that protectionStatus is isolated with listDevices. After a timeout, read listDeviceOperations before you ask again.',
    input: IsolateDeviceInputSchema,
    handler: async (ctx, { deviceId, message }: IsolateDeviceInput) =>
      requestOperation(ctx, deviceId, {
        operation: 'isolateFromNetwork',
        ...(message && { parameters: { message } }),
      }),
  },

  releaseDevice: {
    isTool: false,
    scope: 'destroy',
    description:
      'Ask to lift the network isolation of one computer. The computer must be active. An answer without error means that WithSecure created the request, not that the isolation is lifted. Returns the operationId of the request: follow it with listDeviceOperations until it is finished, then read protectionStatus with listDevices. After a timeout, read listDeviceOperations before you ask again.',
    input: DeviceInputSchema,
    handler: async (ctx, { deviceId }: DeviceInput) =>
      requestOperation(ctx, deviceId, { operation: 'releaseFromNetworkIsolation' }),
  },

  scanDevice: {
    isTool: true,
    scope: 'write',
    description:
      'Ask for a malware scan of one computer or mobile device. The device must be active. An answer without error means that WithSecure created the request, not that the scan is done. Returns the operationId of the request: follow it with listDeviceOperations.',
    input: DeviceInputSchema,
    handler: async (ctx, { deviceId }: DeviceInput) =>
      requestOperation(ctx, deviceId, { operation: 'scanForMalware' }),
  },

  terminateProcess: {
    isTool: false,
    scope: 'destroy',
    description:
      'Terminate processes on one device, by path, ID or name. Prefer the full path, as exePath in listDetections gives it. On Windows, leave .exe out of a name. On macOS and Linux, the case counts and the extension is part of the name. A process ID can belong to another process since the detection. The device must be online and have Advanced response in its profile. Returns the id of the response action, which does not prove the result: pass it as actionId to listResponseActions and read state and result.',
    input: TerminateProcessInputSchema,
    handler: async (
      ctx,
      { organizationId, deviceId, os, comment, ...lists }: TerminateProcessInput
    ) => {
      const action = await withSecureRequest<{ id?: string }>(ctx, {
        method: 'POST',
        path: '/response-actions/v1/execute/terminateProcess',
        data: {
          organizationId,
          targets: [deviceId],
          comment,
          parameters: { os, match: PROCESS_LISTS.find((name) => lists[name]), ...lists },
        },
        expectedStatus: 201,
      });
      if (!action.id) {
        throw new Error(
          'WithSecure returned no ID for the response action. Look for it with listResponseActions before you try again.'
        );
      }
      return action;
    },
  },

  listResponseActions: {
    isTool: true,
    scope: 'read',
    description:
      'List the response actions of one organization, such as the termination of a process, newest first. Returns items and, when there is another page, nextAnchor. The state finished does not mean that it succeeded: read result, which is succeeded, failed, timeout or cancelled.',
    input: ListResponseActionsInputSchema,
    handler: async (ctx, input: ListResponseActionsInput) =>
      withSecureRequest(ctx, {
        method: 'GET',
        path: '/response-actions/v1/responses',
        params: { ...input },
      }),
  },
};
