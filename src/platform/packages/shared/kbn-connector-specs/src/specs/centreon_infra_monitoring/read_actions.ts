/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import type { ConnectorSpec } from '../../connector_spec';
import { centreonRequest, receivedList, targetPath } from './client';
import {
  GetTimelineInputSchema,
  ListDowntimesInputSchema,
  ListHostGroupsInputSchema,
  ListResourcesInputSchema,
  PageInputSchema,
  TargetInputSchema,
} from './types';
import type {
  GetTimelineInput,
  ListDowntimesInput,
  ListHostGroupsInput,
  ListResourcesInput,
  PageInput,
  TargetInput,
} from './types';

type CentreonObject = Record<string, unknown>;

interface CentreonPage {
  result: CentreonObject[];
  meta: CentreonObject;
}

interface ResourceDetail extends CentreonObject {
  downtimes: CentreonObject[];
}

const withoutFields = ({ result, meta }: CentreonPage, fields: string[]): CentreonPage => ({
  result: receivedList(result).map((item) => omit(item, fields)),
  meta,
});

const contains = (value: string) => ({ $lk: `%${value}%` });

/**
 * Centreon ignores a field that it doesn't know and then returns everything, so the search is written
 * here and no action takes one. It reads only the first operator of a field, so each condition is an
 * object of its own.
 */
const resourceSearch = (input: ListResourcesInput): string | undefined => {
  const { hostName, hostNameContains, hostAddress, serviceName } = input;
  const conditions = [
    hostName && { 'h.name': { $eq: hostName } },
    hostNameContains && { 'h.name': contains(hostNameContains) },
    // The first field is the address of a host, the second one the address of the host of a service.
    hostAddress && {
      $or: [{ fqdn: { $eq: hostAddress } }, { 'h.address': { $eq: hostAddress } }],
    },
    serviceName && { 's.description': { $eq: serviceName } },
  ].filter(Boolean);
  return conditions.length > 0 ? JSON.stringify({ $and: conditions }) : undefined;
};

export const readActions: ConnectorSpec['actions'] = {
  listResources: {
    isTool: true,
    scope: 'read',
    description:
      'List Centreon hosts and services with their status, the most recent change first. All filters apply together. Returns IDs, names, addresses, output texts, and whether each one is acknowledged or in downtime. An empty list can also mean that the monitoring engine is stopped: check with listMonitoringServers. The total stops at 1,000, and is_approximate is then true.',
    input: ListResourcesInputSchema,
    handler: async (ctx, input: ListResourcesInput) => {
      const { types = ['host', 'service'], states, statuses, hostGroupNames, limit, page } = input;
      const resources = await centreonRequest<CentreonPage>(ctx, {
        method: 'GET',
        path: '/monitoring/resources',
        params: {
          types: JSON.stringify(types),
          states: states && JSON.stringify(states),
          statuses: statuses && JSON.stringify(statuses),
          hostgroup_names: hostGroupNames && JSON.stringify(hostGroupNames),
          search: resourceSearch(input),
          sort_by: JSON.stringify({ last_status_change: 'DESC' }),
          limit,
          page,
        },
      });
      // More than half of the size of a page.
      return withoutFields(resources, ['links', 'icon', 'extra']);
    },
  },

  getResource: {
    isTool: true,
    scope: 'read',
    description:
      'Get one Centreon host or service: status, output, performance data with thresholds, acknowledgement, downtimes, groups, and whether it accepts passive checks. Use it to see the result of acknowledge, removeAcknowledgement, runCheck, and submitResult, about 20 seconds after the call. A date in 1970 means that there is no date.',
    input: TargetInputSchema,
    handler: async (ctx, input: TargetInput) => {
      const { downtimes, ...resource } = await centreonRequest<ResourceDetail>(ctx, {
        method: 'GET',
        path: `/monitoring/resources${targetPath(input)}`,
      });
      return {
        // The arguments of a check command can hold a password. The specification also has one in the
        // host of a service. In Centreon 26.10, the ID of a monitoring server can be above the largest
        // integer that JavaScript keeps exact.
        ...omit(resource, [
          'links',
          'icon',
          'command_line',
          'parent.command_line',
          'acknowledgement.poller_id',
        ]),
        downtimes: receivedList(downtimes).map((downtime) => omit(downtime, 'poller_id')),
      };
    },
  },

  getTimeline: {
    isTool: true,
    scope: 'read',
    description:
      'List the history of one Centreon host or service, newest first: status changes, notifications, downtimes, acknowledgements, and comments. Use it to see a comment about 20 seconds after addComment.',
    input: GetTimelineInputSchema,
    handler: async (ctx, { type, limit, page, ...target }: GetTimelineInput) =>
      centreonRequest<CentreonPage>(ctx, {
        method: 'GET',
        path: `/monitoring${targetPath(target)}/timeline`,
        params: { search: type && JSON.stringify({ type: { $eq: type } }), limit, page },
      }),
  },

  listDowntimes: {
    isTool: true,
    scope: 'read',
    description:
      'List planned and running Centreon downtimes, the highest ID first, with the ID that cancelDowntime needs. service_id is 0 for the host itself. Leaves out finished and canceled downtimes. A new downtime appears about 20 seconds after scheduleDowntime: find it by its comment and dates.',
    input: ListDowntimesInputSchema,
    handler: async (ctx, { hostId, limit, page }: ListDowntimesInput) => {
      const conditions = [
        ...(hostId ? [{ 'host.id': { $eq: hostId } }] : []),
        { is_cancelled: { $neq: 1 } },
        { end_time: { $gt: Math.floor(Date.now() / 1000) } },
      ];
      const downtimes = await centreonRequest<CentreonPage>(ctx, {
        method: 'GET',
        path: '/monitoring/downtimes',
        params: { search: JSON.stringify({ $and: conditions }), limit, page },
      });
      return withoutFields(downtimes, ['poller_id', 'internal_id', 'max_date']);
    },
  },

  listHostGroups: {
    isTool: true,
    scope: 'read',
    description: 'List Centreon host groups, to get the exact names that listResources needs.',
    input: ListHostGroupsInputSchema,
    handler: async (ctx, { nameContains, limit, page }: ListHostGroupsInput) =>
      centreonRequest<CentreonPage>(ctx, {
        method: 'GET',
        path: '/monitoring/hostgroups',
        params: {
          show_host: false,
          search: nameContains && JSON.stringify({ name: contains(nameContains) }),
          limit,
          page,
        },
      }),
  },

  listMonitoringServers: {
    isTool: true,
    scope: 'read',
    description:
      'List the Centreon monitoring servers and whether their engine is running. When is_running is false, Centreon no longer lists the hosts of that server, and a change can be lost without an error. last_alive is in Unix seconds.',
    input: PageInputSchema,
    handler: async (ctx, { limit, page }: PageInput) => {
      const servers = await centreonRequest<CentreonPage>(ctx, {
        method: 'GET',
        path: '/monitoring/servers',
        params: { limit, page },
      });
      // In Centreon 26.10, the ID can be above the largest integer that JavaScript keeps exact.
      return withoutFields(servers, ['id']);
    },
  },
};
