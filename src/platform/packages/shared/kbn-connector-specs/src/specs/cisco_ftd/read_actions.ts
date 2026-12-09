/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { ftdRequest } from './client';
import type { FtdPage } from './client';
import {
  GetDeploymentStatusInputSchema,
  ListAccessPoliciesInputSchema,
  ListAccessRulesInputSchema,
  ListInterfacesInputSchema,
  ListNetworkGroupsInputSchema,
  ListNetworkObjectsInputSchema,
} from './types';
import type {
  GetDeploymentStatusInput,
  ListAccessPoliciesInput,
  ListAccessRulesInput,
  ListInterfacesInput,
  ListNetworkGroupsInput,
  ListNetworkObjectsInput,
} from './types';

const interfacePath = (input: ListInterfacesInput): string => {
  if (input.type === 'subinterface') {
    return `/devices/default/interfaces/${encodeURIComponent(
      input.parentInterfaceId ?? ''
    )}/subinterfaces`;
  }
  return input.type === 'bridgegroup'
    ? '/devices/default/bridgegroupinterfaces'
    : '/devices/default/interfaces';
};

export const readActions: ConnectorSpec['actions'] = {
  listAccessPolicies: {
    isTool: true,
    scope: 'read',
    description:
      'List the access policies of the device (Device Manager normally has one). Returns items (id, name, defaultAction) and paging. Use an id as parentId for listAccessRules and the other access rule actions.',
    input: ListAccessPoliciesInputSchema,
    handler: async (ctx, input: ListAccessPoliciesInput) =>
      ftdRequest<FtdPage>(ctx, {
        method: 'GET',
        path: '/policy/accesspolicies',
        params: { offset: input.offset, limit: input.limit, filter: input.filter },
      }),
  },

  listAccessRules: {
    isTool: true,
    scope: 'read',
    description:
      'List the rules of one access policy in policy order, one page at a time. Returns items (id, name, ruleAction, sourceNetworks, destinationNetworks) and paging. Filter by name, for example name:block-198.51.100.7.',
    input: ListAccessRulesInputSchema,
    handler: async (ctx, input: ListAccessRulesInput) =>
      ftdRequest<FtdPage>(ctx, {
        method: 'GET',
        path: `/policy/accesspolicies/${encodeURIComponent(input.parentId)}/accessrules`,
        params: {
          offset: input.offset,
          limit: input.limit,
          filter: input.filter,
          includeHitCounts: input.includeHitCounts,
        },
      }),
  },

  listNetworkObjects: {
    isTool: true,
    scope: 'read',
    description:
      'List network objects (hosts, networks, ranges, FQDNs) one page at a time; filter by name (name:block-198.51.100.7) or subType (subType:HOST). Returns items (id, name, subType, value, version) and paging. Use it to find an object id or check whether an IP is already modelled.',
    input: ListNetworkObjectsInputSchema,
    handler: async (ctx, input: ListNetworkObjectsInput) =>
      ftdRequest<FtdPage>(ctx, {
        method: 'GET',
        path: '/object/networks',
        params: { offset: input.offset, limit: input.limit, filter: input.filter },
      }),
  },

  listNetworkGroups: {
    isTool: true,
    scope: 'read',
    description:
      'List network groups and their member references one page at a time; filter by name (name:<group name>). Returns items (id, name, objects, version) and paging.',
    input: ListNetworkGroupsInputSchema,
    handler: async (ctx, input: ListNetworkGroupsInput) =>
      ftdRequest<FtdPage>(ctx, {
        method: 'GET',
        path: '/object/networkgroups',
        params: { offset: input.offset, limit: input.limit, filter: input.filter },
      }),
  },

  listInterfaces: {
    isTool: true,
    scope: 'read',
    description:
      'List device interfaces one page at a time. type physical (default) lists physical interfaces with their logical names; subinterface lists the VLAN subinterfaces of one physical interface (parentInterfaceId); bridgegroup lists bridge-group interfaces. Returns items and paging.',
    input: ListInterfacesInputSchema,
    handler: async (ctx, input: ListInterfacesInput) =>
      ftdRequest<FtdPage>(ctx, {
        method: 'GET',
        path: interfacePath(input),
        params: { offset: input.offset, limit: input.limit, filter: input.filter },
      }),
  },

  getDeploymentStatus: {
    isTool: true,
    scope: 'read',
    description:
      'Get one deployment job by the id deploy returned. state is the raw device value: QUEUED or DEPLOYING is still running; DEPLOYED, DEPLOY_FAILED or DEPLOY_TIMEOUT is finished. Poll until finished.',
    input: GetDeploymentStatusInputSchema,
    handler: async (ctx, input: GetDeploymentStatusInput) =>
      ftdRequest(ctx, {
        method: 'GET',
        path: `/operational/deploy/${encodeURIComponent(input.deploymentId)}`,
      }),
  },
};
