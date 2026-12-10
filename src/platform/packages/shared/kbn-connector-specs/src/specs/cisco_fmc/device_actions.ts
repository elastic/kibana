/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { fmcRequest, idSegment, readPage, withoutLinks } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  DeployToDevicesInput,
  GetDeploymentStatusInput,
  GetPendingChangesInput,
  ListDeployableDevicesInput,
  ListInput,
} from './types';
import {
  DeployToDevicesInputSchema,
  GetDeploymentStatusInputSchema,
  GetPendingChangesInputSchema,
  ListDeployableDevicesInputSchema,
  ListInputSchema,
} from './types';

export const deviceActions: ConnectorSpec['actions'] = {
  listDevices: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDevices,
    input: ListInputSchema,
    handler: async (ctx, input: ListInput) =>
      readPage(ctx, 'listDevices', '/devices/devicerecords', input),
  },

  listDeployableDevices: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDeployableDevices,
    input: ListDeployableDevicesInputSchema,
    handler: async (ctx, input: ListDeployableDevicesInput) =>
      readPage(ctx, 'listDeployableDevices', '/deployment/deployabledevices', input, {
        groupDependency: input.groupDependency,
      }),
  },

  getPendingChanges: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getPendingChanges,
    input: GetPendingChangesInputSchema,
    handler: async (ctx, input: GetPendingChangesInput) => ({
      deviceId: input.deviceId,
      ...(await readPage(
        ctx,
        'getPendingChanges',
        `/deployment/deployabledevices/${idSegment(input.deviceId)}/pendingchanges`,
        input,
        { filter: input.filter }
      )),
    }),
  },

  getDeploymentStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDeploymentStatus,
    input: GetDeploymentStatusInputSchema,
    handler: async (ctx, input: GetDeploymentStatusInput) => {
      const data = await fmcRequest(ctx, {
        action: 'getDeploymentStatus',
        method: 'GET',
        path: `/job/taskstatuses/${idSegment(input.taskId)}`,
        domainUUID: input.domainUUID,
      });
      return withoutLinks(data);
    },
  },

  deployToDevices: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deployToDevices,
    input: DeployToDevicesInputSchema,
    handler: async (ctx, input: DeployToDevicesInput) => {
      const data = await fmcRequest(ctx, {
        action: 'deployToDevices',
        method: 'POST',
        path: '/deployment/deploymentrequests',
        domainUUID: input.domainUUID,
        data: {
          type: 'DeploymentRequest',
          version: input.version,
          deviceList: input.deviceIds,
          forceDeploy: input.forceDeploy,
          ignoreWarning: input.ignoreWarning,
          ...(input.deploymentNote !== undefined ? { deploymentNote: input.deploymentNote } : {}),
        },
      });
      return withoutLinks(data);
    },
  },
};
