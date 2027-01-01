/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { buildRpc, capItems, list, rpcRequest, text, texts, type XmlElement } from './client';
import { HIERARCHY_PATHS, RPC } from './constants';
import { getConfigurationBody, readPolicies, subtreePath } from './junos_config';
import {
  ExecuteRpcInputSchema,
  GetSystemInformationInputSchema,
  ListApplicationsInputSchema,
  ListSecurityPoliciesInputSchema,
  type ExecuteRpcInput,
  type ListApplicationsInput,
  type ListSecurityPoliciesInput,
} from './types';

/** The zone-pair and name filter of a policy read, as the content of the zone-pair element. */
const policiesFilter = (input: ListSecurityPoliciesInput): object | string => {
  const filter = {
    ...(input.fromZone === undefined ? {} : { 'from-zone-name': input.fromZone }),
    ...(input.toZone === undefined ? {} : { 'to-zone-name': input.toZone }),
    ...(input.policyName === undefined ? {} : { policy: { name: input.policyName } }),
  };
  return Object.keys(filter).length === 0 ? '' : { policy: filter };
};

export const readActions: ConnectorSpec['actions'] = {
  listSecurityPolicies: {
    isTool: true,
    scope: 'read',
    description:
      'List the zone-pair security policies on the SRX, those configured under a from-zone and to-zone pair. Global policies are not read. Reads the configuration with inheritance, so policies supplied through configuration groups are included, a suspended policy is still listed with an inactive flag, and the candidate database also shows staged edits that are not committed yet; read the committed database to see what the device enforces now. Returns each policy with its zones, its match, its action and whether it is inactive, plus the count and whether the answer was cut at the limit. Sends one request.',
    input: ListSecurityPoliciesInputSchema,
    handler: async (ctx, input: ListSecurityPoliciesInput) => {
      const reply = await rpcRequest(
        ctx,
        'listSecurityPolicies',
        getConfigurationBody({
          database: input.database,
          // Policies supplied through apply-groups are only in the reply when inheritance is asked for.
          inherit: 'groups',
          subtree: subtreePath(['security', RPC.policiesSubtree], policiesFilter(input)),
        })
      );
      const page = capItems(readPolicies(reply.root), input.limit);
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
      'List the applications and application sets the SRX knows, so a block can name one that exists. The applications that come with Junos OS are included by default. nameContains is applied by the connector to the answer, because the device has no name filter for this read. Returns each entry with its name, type, protocol and destination port, its terms (each with its own protocol and ports, where most applications that ship with Junos OS keep them) and set members, plus the count and whether the answer was cut at the limit. Sends one request.',
    input: ListApplicationsInputSchema,
    handler: async (ctx, input: ListApplicationsInput) => {
      const reply = await rpcRequest(
        ctx,
        'listApplications',
        getConfigurationBody({
          database: 'committed',
          inherit: input.includePredefined ? 'defaults' : 'groups',
          subtree: subtreePath(['applications']),
        })
      );
      const section = reply.root.applications as XmlElement | undefined;
      const entries = [
        ...list(section?.application).map((element) => {
          const entry = element as XmlElement;
          return {
            name: text(entry.name),
            type: 'application',
            protocol: text(entry.protocol),
            destinationPort: text(entry['destination-port']),
            // Many applications, including most that ship with Junos OS, define the protocol and
            // ports in terms instead of on the application itself.
            terms: list(entry.term).map((termElement) => {
              const term = termElement as XmlElement;
              return {
                name: text(term.name),
                protocol: text(term.protocol),
                sourcePort: text(term['source-port']),
                destinationPort: text(term['destination-port']),
              };
            }),
            members: [] as string[],
          };
        }),
        ...list(section?.['application-set']).map((element) => {
          const entry = element as XmlElement;
          return {
            name: text(entry.name),
            type: 'application-set',
            protocol: undefined,
            destinationPort: undefined,
            terms: [],
            // A set can hold applications and other application sets.
            members: [...list(entry.application), ...list(entry['application-set'])].flatMap(
              (member) => texts((member as XmlElement).name)
            ),
          };
        }),
      ];
      const { nameContains } = input;
      const matching = nameContains
        ? entries.filter((entry) => entry.name?.includes(nameContains))
        : entries;
      const page = capItems(matching, input.limit);
      return { count: page.items.length, truncated: page.truncated, applications: page.items };
    },
  },

  getSystemInformation: {
    isTool: true,
    scope: 'read',
    description:
      'Read the host name, hardware model, operating system family and Junos OS release of the SRX. Use it to confirm which device a run is talking to before anything is changed. Sends one request.',
    input: GetSystemInformationInputSchema,
    handler: async (ctx) => {
      const { root } = await rpcRequest(
        ctx,
        'getSystemInformation',
        buildRpc(RPC.systemInformation)
      );
      return {
        hostName: text(root['host-name']),
        model: text(root['hardware-model']),
        family: text(root['os-name']),
        osRelease: text(root['os-version']),
      };
    },
  },

  executeRpc: {
    // Not an agent tool: the allow list below is the only thing that keeps this read-only.
    isTool: false,
    scope: 'read',
    description:
      'Run one read-only device request by name. Only the names on the connector list are accepted: the device has no read-only mode of its own, so the list is the only control. The connector builds the request from the name and plain name-and-value parameters; raw request text is never accepted. get-configuration is offered only for a small set of subtrees, because a configuration read can expose secrets, and with compare it returns the text difference against an earlier committed configuration. Returns the device reply.',
    input: ExecuteRpcInputSchema,
    handler: async (ctx, input: ExecuteRpcInput) => {
      const body =
        input.rpc === 'get-configuration' && input.hierarchy !== undefined
          ? getConfigurationBody({
              database: input.database,
              compareRollback: input.compare === undefined ? undefined : (input.rollbackIndex ?? 0),
              subtree: subtreePath(HIERARCHY_PATHS[input.hierarchy]),
            })
          : buildRpc(
              input.rpc,
              Object.fromEntries(
                (input.parameters ?? []).map((parameter) => [parameter.name, parameter.value])
              )
            );
      const { root } = await rpcRequest(ctx, 'executeRpc', body);
      return { rpc: input.rpc, result: root };
    },
  },
};
