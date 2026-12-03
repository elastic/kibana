/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** Ids the device assigns (policies, rules, objects, groups, interfaces, deployment jobs). */
const deviceId = (description: string) => z.guid().max(36).describe(description);

/** A name that is also used in a `name:<value>` device filter; the device refuses ':' in names. */
const filterSafeName = (description: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine((value) => !/[;:]/.test(value), 'Must not contain ";" or ":"')
    .describe(description);

const IpAddress = () =>
  z
    .union([z.ipv4().max(15), z.ipv6().max(45)])
    .describe('One IPv4 or IPv6 address, without a mask or range');

const paging = {
  offset: z
    .number()
    .int()
    .min(0)
    .max(1000000)
    .optional()
    .describe('Index of the first item, 0-based (default 0)'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe('Items per page, 1 to 1000 (device default 10)'),
};

const filter = (keys: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(256)
    .optional()
    .describe(
      `Device filter {key}{operator}{value}, clauses joined by ";". Operators ":" equals (not case-sensitive), "!" not equals, "~" contains. Keys: ${keys}. Full-text search is fts~{text} and cannot be combined with other keys.`
    );

const networkReference = () =>
  z
    .object({
      id: deviceId('Network object or group id'),
      type: z
        .enum(['networkobject', 'networkobjectgroup'])
        .describe('networkobject for an object, networkobjectgroup for a group'),
      name: z.string().max(128).optional().describe('Name of the object or group'),
    })
    .strict();

export const ListAccessPoliciesInputSchema = lazySchema(() =>
  z.object({ ...paging, filter: filter('name') }).strict()
);

export const ListAccessRulesInputSchema = lazySchema(() =>
  z
    .object({
      parentId: deviceId('Access policy id from listAccessPolicies'),
      ...paging,
      filter: filter('name, fetchZeroHitCount, urlcategory'),
      includeHitCounts: z.boolean().optional().describe('Include rule hit counts (default false)'),
    })
    .strict()
);

export const ListNetworkObjectsInputSchema = lazySchema(() =>
  z.object({ ...paging, filter: filter('name, subType') }).strict()
);

export const ListNetworkGroupsInputSchema = lazySchema(() =>
  z.object({ ...paging, filter: filter('name') }).strict()
);

export const INTERFACE_TYPES = ['physical', 'subinterface', 'bridgegroup'] as const;

export const ListInterfacesInputSchema = lazySchema(() =>
  z
    .object({
      type: z
        .enum(INTERFACE_TYPES)
        .default('physical')
        .describe(
          'physical (default): physical interfaces; subinterface: VLAN subinterfaces of one physical interface; bridgegroup: bridge-group (BVI) interfaces'
        ),
      parentInterfaceId: deviceId(
        'Physical interface id (items[].id of type physical); required with type subinterface only'
      ).optional(),
      ...paging,
      filter: filter('name, present for physical interfaces'),
    })
    .strict()
    .refine(
      (input) => (input.type === 'subinterface') === (input.parentInterfaceId !== undefined),
      {
        message: 'parentInterfaceId is required with type subinterface and not allowed otherwise',
        path: ['parentInterfaceId'],
      }
    )
);

const blockTarget = {
  ip: IpAddress(),
  parentId: deviceId(
    'Access policy id from listAccessPolicies; default the first access policy of the device'
  ).optional(),
  ruleName: filterSafeName(
    'Name of the network object and the rule, up to 128 characters, without ":"; default block-<ip>, an IPv6 address with "-" for ":"'
  ).optional(),
};

export const BlockIpInputSchema = lazySchema(() =>
  z
    .object({
      ...blockTarget,
      direction: z
        .enum(['source', 'destination'])
        .default('source')
        .describe('Block traffic from the IP (source, default) or to it (destination)'),
    })
    .strict()
);

export const UnblockIpInputSchema = lazySchema(() => z.object(blockTarget).strict());

export const GetDeploymentStatusInputSchema = lazySchema(() =>
  z.object({ deploymentId: deviceId('Deployment job id returned by deploy') }).strict()
);

export const DeployInputSchema = lazySchema(() => z.object({}).strict());

export const CreateAccessRuleInputSchema = lazySchema(() =>
  z
    .object({
      parentId: deviceId('Access policy id from listAccessPolicies'),
      name: z.string().trim().min(1).max(128).describe('Rule name, up to 128 characters'),
      ruleAction: z.enum(['PERMIT', 'TRUST', 'DENY']).describe('PERMIT, TRUST or DENY'),
      sourceNetworks: z
        .array(networkReference())
        .max(50)
        .optional()
        .describe('Source network objects or groups, up to 50'),
      destinationNetworks: z
        .array(networkReference())
        .max(50)
        .optional()
        .describe('Destination network objects or groups, up to 50'),
      eventLogAction: z
        .enum(['LOG_FLOW_END', 'LOG_BOTH', 'LOG_NONE'])
        .optional()
        .describe('Connection logging; the device default when not given'),
      at: z
        .number()
        .int()
        .min(0)
        .max(100000)
        .optional()
        .describe('Position in the policy: 0 = top; not given = end'),
    })
    .strict()
    .refine(
      (input) => Boolean(input.sourceNetworks?.length || input.destinationNetworks?.length),
      'Give sourceNetworks or destinationNetworks: a rule with neither matches all traffic'
    )
);

export const DeleteAccessRuleInputSchema = lazySchema(() =>
  z
    .object({
      parentId: deviceId('Access policy id from listAccessPolicies'),
      ruleId: deviceId('Access rule id (listAccessRules items[].id)'),
    })
    .strict()
);

export const CreateNetworkObjectInputSchema = lazySchema(() =>
  z
    .object({
      name: z.string().trim().min(1).max(128).describe('Object name, up to 128 characters'),
      subType: z
        .enum(['HOST', 'NETWORK', 'RANGE', 'FQDN'])
        .describe('HOST, NETWORK, RANGE or FQDN'),
      value: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .refine((value) => !value.includes(';'), 'Must not contain ";"')
        .describe(
          'HOST: one address (10.0.0.1); NETWORK: CIDR (10.0.0.0/24); RANGE: 10.0.0.1-10.0.0.9; FQDN: a domain name'
        ),
      description: z.string().max(200).optional().describe('Description, up to 200 characters'),
      dnsResolution: z
        .enum(['IPV4_ONLY', 'IPV6_ONLY', 'IPV4_AND_IPV6'])
        .optional()
        .describe('FQDN only: the address families the name resolves to'),
    })
    .strict()
    .refine((input) => input.dnsResolution === undefined || input.subType === 'FQDN', {
      message: 'dnsResolution is accepted only with subType FQDN',
      path: ['dnsResolution'],
    })
);

export const DeleteNetworkObjectInputSchema = lazySchema(() =>
  z.object({ objectId: deviceId('Network object id (listNetworkObjects)') }).strict()
);

export const CreateNetworkGroupInputSchema = lazySchema(() =>
  z
    .object({
      name: z.string().trim().min(1).max(128).describe('Group name, up to 128 characters'),
      description: z.string().max(200).optional().describe('Description, up to 200 characters'),
      objectIds: z
        .array(deviceId('Network object id'))
        .min(1)
        .max(100)
        .describe('Network object ids to include, 1 to 100 (the device refuses an empty group)'),
    })
    .strict()
);

export const DeleteNetworkGroupInputSchema = lazySchema(() =>
  z.object({ groupId: deviceId('Network group id (listNetworkGroups)') }).strict()
);

export const AddToNetworkGroupInputSchema = lazySchema(() =>
  z
    .object({
      groupId: deviceId('Network group id (listNetworkGroups)'),
      objectId: deviceId('Network object id to add (listNetworkObjects)'),
      objectName: z
        .string()
        .max(128)
        .optional()
        .describe('Name of the object, sent in the member reference'),
    })
    .strict()
);

export const RemoveFromNetworkGroupInputSchema = lazySchema(() =>
  z
    .object({
      groupId: deviceId('Network group id (listNetworkGroups)'),
      objectId: deviceId('Network object id to remove'),
    })
    .strict()
);

export type ListAccessPoliciesInput = z.infer<typeof ListAccessPoliciesInputSchema>;
export type ListAccessRulesInput = z.infer<typeof ListAccessRulesInputSchema>;
export type ListNetworkObjectsInput = z.infer<typeof ListNetworkObjectsInputSchema>;
export type ListNetworkGroupsInput = z.infer<typeof ListNetworkGroupsInputSchema>;
export type ListInterfacesInput = z.infer<typeof ListInterfacesInputSchema>;
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;
export type UnblockIpInput = z.infer<typeof UnblockIpInputSchema>;
export type GetDeploymentStatusInput = z.infer<typeof GetDeploymentStatusInputSchema>;
export type CreateAccessRuleInput = z.infer<typeof CreateAccessRuleInputSchema>;
export type DeleteAccessRuleInput = z.infer<typeof DeleteAccessRuleInputSchema>;
export type CreateNetworkObjectInput = z.infer<typeof CreateNetworkObjectInputSchema>;
export type DeleteNetworkObjectInput = z.infer<typeof DeleteNetworkObjectInputSchema>;
export type CreateNetworkGroupInput = z.infer<typeof CreateNetworkGroupInputSchema>;
export type DeleteNetworkGroupInput = z.infer<typeof DeleteNetworkGroupInputSchema>;
export type AddToNetworkGroupInput = z.infer<typeof AddToNetworkGroupInputSchema>;
export type RemoveFromNetworkGroupInput = z.infer<typeof RemoveFromNetworkGroupInputSchema>;
