/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  answerRoot,
  buildXml,
  capItems,
  junosText,
  rpcRequest,
  toArray,
  type XmlNode,
} from './client';
import { HIERARCHY_PATHS, RPC } from './constants';
import {
  configurationRoot,
  getConfigurationBody,
  junosTextList,
  readPolicies,
  subtreePath,
  type PolicyView,
} from './junos_config';
import {
  ExecuteRpcInputSchema,
  GetSystemInformationInputSchema,
  ListApplicationsInputSchema,
  ListSecurityPoliciesInputSchema,
  type ExecuteRpcInput,
  type ListApplicationsInput,
  type ListSecurityPoliciesInput,
} from './types';

/** The zone-pair and name filter of a policy read, as the elements below the policies element. */
const policiesFilter = (input: ListSecurityPoliciesInput): XmlNode[] => {
  const parts: XmlNode[] = [
    ...(input.fromZone === undefined ? [] : [{ name: 'from-zone-name', text: input.fromZone }]),
    ...(input.toZone === undefined ? [] : [{ name: 'to-zone-name', text: input.toZone }]),
    ...(input.policyName === undefined
      ? []
      : [{ name: 'policy', children: [{ name: 'name', text: input.policyName }] }]),
  ];
  return parts.length === 0 ? [] : [{ name: 'policy', children: parts }];
};

const toPolicyOutput = (policy: PolicyView) => ({
  name: policy.name,
  fromZone: policy.fromZone,
  toZone: policy.toZone,
  inactive: policy.inactive,
  action: policy.action,
  match: {
    sourceAddresses: junosTextList(policy.match?.['source-address']),
    destinationAddresses: junosTextList(policy.match?.['destination-address']),
    applications: policy.applications,
  },
});

export const readActions: ConnectorSpec['actions'] = {
  listSecurityPolicies: {
    isTool: true,
    scope: 'read',
    description:
      'List the zone-pair security policies on the SRX, those configured under a from-zone and to-zone pair. Global policies, which the device keeps under security policies global, are not read and are not supported by this connector. Reads the configuration, so a suspended policy is still listed and carries an inactive flag, and the candidate database also shows edits that are staged but not yet committed. Use the committed database to see what the device enforces right now. The zone and name filters narrow the subtree the device reads. Returns each policy with its zones, its match, its action and whether it is inactive, plus the count and whether the answer was cut at the limit. Sends one request.',
    input: ListSecurityPoliciesInputSchema,
    handler: async (ctx, input: ListSecurityPoliciesInput) => {
      const answer = await rpcRequest(ctx, {
        action: 'listSecurityPolicies',
        json: true,
        body: getConfigurationBody({
          database: input.database,
          format: 'json',
          subtree: subtreePath(['security', RPC.policiesSubtree], policiesFilter(input)),
        }),
      });
      const policies = readPolicies(answer).map((policy) => toPolicyOutput(policy));
      const page = capItems(policies, input.limit);
      return {
        database: input.database,
        count: page.items.length,
        truncated: page.truncated,
        policies: page.items,
      };
    },
  },

  listApplications: {
    isTool: true,
    scope: 'read',
    description:
      "List the applications and application sets the SRX knows, so a block can name one that exists. The applications that come with Junos OS live in a hidden group and are only returned when inherited defaults are requested, which is the default here. The device has no name filter for a configuration read, so nameContains, trimmed, is applied by the connector to the answer; an empty value means no filter. Returns each entry's name, type, protocol, destination port and set members, plus the count and whether the answer was cut at the limit. Sends one request.",
    input: ListApplicationsInputSchema,
    handler: async (ctx, input: ListApplicationsInput) => {
      const answer = await rpcRequest(ctx, {
        action: 'listApplications',
        json: true,
        body: getConfigurationBody({
          database: 'committed',
          format: 'json',
          inheritDefaults: input.includePredefined,
          subtree: subtreePath(['applications']),
        }),
      });
      const [section] = toArray(configurationRoot(answer).applications);
      const applications = [
        ...toArray(section?.application).map((entry) => ({
          name: junosText(entry.name),
          type: 'application',
          protocol: junosText(entry.protocol),
          destinationPort: junosText(entry['destination-port']),
          members: [] as string[],
        })),
        ...toArray(section?.['application-set']).map((entry) => ({
          name: junosText(entry.name),
          type: 'application-set',
          protocol: undefined,
          destinationPort: undefined,
          // A Junos application set can hold other application sets as well as applications. Reading
          // only `application` returns an empty member list for a set built from nested sets, which
          // understates what blocking that set would affect.
          members: [...toArray(entry.application), ...toArray(entry['application-set'])]
            .map((member) => junosText(member.name))
            .filter((member): member is string => member !== undefined),
        })),
      ];
      // The schema trims the text, so a value that was only spaces arrives empty and is no filter.
      const { nameContains } = input;
      const matching =
        nameContains === undefined || nameContains === ''
          ? applications
          : applications.filter((entry) => entry.name?.includes(nameContains));
      const page = capItems(matching, input.limit);
      return { count: page.items.length, truncated: page.truncated, applications: page.items };
    },
  },

  getSystemInformation: {
    isTool: true,
    scope: 'read',
    description:
      'Read high-level information about the SRX: host name, hardware model, operating system family and Junos OS release. Use it to confirm which device a run is talking to before anything is changed. Sends one request.',
    input: GetSystemInformationInputSchema,
    handler: async (ctx) => {
      const answer = await rpcRequest(ctx, {
        action: 'getSystemInformation',
        json: true,
        body: buildXml({ name: RPC.systemInformation }),
      });
      // Read by name: the order of these fields in the device's own output changed in a recent release.
      const [information] = answerRoot(answer);
      return {
        hostName: junosText(information?.['host-name']),
        model: junosText(information?.['hardware-model']),
        family: junosText(information?.['os-name']),
        osRelease: junosText(information?.['os-version']),
      };
    },
  },

  executeRpc: {
    // Not an agent tool: the list below is the only thing that keeps this read-only, and a change
    // to it would widen what an autonomous caller can reach on the device.
    isTool: false,
    scope: 'read',
    description:
      'Run one read-only device request by name. Only the names on the connector list are accepted, and that list holds explicit names, never a name pattern: the device has no read-only mode of its own and its REST service will run any request it is given, so the list is the only control. Raw request text is never accepted; the connector builds the request document itself from the chosen name and plain name-and-value parameters. The configuration read is offered only for a small set of allowed subtrees, because a configuration read can expose secrets. Returns the device answer together with the form it arrived in.',
    input: ExecuteRpcInputSchema,
    handler: async (ctx, input: ExecuteRpcInput) => {
      const action = 'executeRpc';
      if (input.rpc === 'get-configuration' && input.hierarchy !== undefined) {
        const answer = await rpcRequest(ctx, {
          action,
          json: input.compare === undefined,
          body: getConfigurationBody({
            database: input.database,
            format: input.compare === undefined ? 'json' : 'text',
            compare: input.compare,
            rollbackIndex: input.rollbackIndex,
            subtree: subtreePath(HIERARCHY_PATHS[input.hierarchy]),
          }),
        });
        return { rpc: input.rpc, format: answer.format, result: answer.body };
      }

      const answer = await rpcRequest(ctx, {
        action,
        json: true,
        body: buildXml({
          name: input.rpc,
          children: (input.parameters ?? []).map((parameter) => ({
            name: parameter.name,
            text: parameter.value,
          })),
        }),
      });
      return { rpc: input.rpc, format: answer.format, result: answer.body };
    },
  },
};
