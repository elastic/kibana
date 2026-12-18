/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEPLOY_DEVICES_MAX,
  DNS_RESOLUTIONS,
  GROUP_MEMBER_TYPES,
  NETWORK_OBJECT_TYPE_NAMES,
  PAGE_SIZE_MAX,
  RULE_ACTIONS,
  RULE_SECTIONS,
} from './constants';

/** FMC ids are 8-4-4-4-12 hex but not RFC-version UUIDs, so z.guid() and not z.uuid(). */
const fmcId = (description: string) => z.guid().max(36).describe(description);

const idList = (description: string) =>
  z.array(z.guid().max(36)).max(1000).optional().describe(description);

/** Network references of an access rule: FMC drops a reference without its type, so each one carries it. */
const networkRefs = (description: string) =>
  z
    .array(
      z.strictObject({
        id: fmcId('Network object or group id.'),
        type: z
          .enum(GROUP_MEMBER_TYPES)
          .describe('FMC type of the object: Host, Network, Range, FQDN or NetworkGroup.'),
      })
    )
    .max(1000)
    .optional()
    .describe(description);

const domainUUID = () =>
  fmcId(
    'Domain UUID for a multi-domain FMC. Omit to use the domain of the sign-in (usually Global).'
  ).optional();

const pageFields = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE_MAX)
    .optional()
    .describe('Items per page, 1 to 1000. FMC returns 25 when omitted.'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .optional()
    .describe('Index of the first item to return (0-based). Add limit to read the next page.'),
  expanded: z
    .boolean()
    .optional()
    .describe('true returns full objects; without it FMC returns only id, name and type.'),
  domainUUID: domainUUID(),
});

const isAddress = (value: string) =>
  z.ipv4().safeParse(value).success || z.ipv6().safeParse(value).success;
const isCidr = (value: string) =>
  z.cidrv4().safeParse(value).success || z.cidrv6().safeParse(value).success;
const isRange = (value: string) => {
  const [start, end, ...rest] = value.split('-');
  if (end === undefined || rest.length > 0) return false;
  return [z.ipv4(), z.ipv6()].some(
    (ip) => ip.safeParse(start).success && ip.safeParse(end).success
  );
};

/** FMC literal type of a validated literalValue: an address is a Host, a CIDR is a Network. */
export const literalType = (value: string): 'Host' | 'Network' =>
  isAddress(value) ? 'Host' : 'Network';

const VALUE_FORMATS: Record<
  (typeof NETWORK_OBJECT_TYPE_NAMES)[number],
  { check: (value: string) => boolean; message: string }
> = {
  host: {
    check: isAddress,
    message: 'value must be an IPv4 or IPv6 address for objectType host',
  },
  network: {
    check: isCidr,
    message: 'value must be an IPv4 or IPv6 CIDR for objectType network',
  },
  range: {
    check: isRange,
    message: 'value must be start-end with two addresses of the same family for objectType range',
  },
  fqdn: {
    // z.hostname() also accepts an IPv4 address and a single label such as localhost.
    check: (value) =>
      value.includes('.') && !isAddress(value) && z.hostname().safeParse(value).success,
    message: 'value must be a domain name for objectType fqdn',
  },
};

const literalValue = (description: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((value) => isAddress(value) || isCidr(value), {
      message: 'literalValue must be an IPv4 or IPv6 address or CIDR',
    })
    .optional()
    .describe(description);

const exactlyOneMember = (input: { objectId?: string; literalValue?: string }) =>
  (input.objectId === undefined) !== (input.literalValue === undefined);

const objectTypeWithObjectId = (input: { objectId?: string; objectType?: string }) =>
  (input.objectId === undefined) === (input.objectType === undefined);

export const ListInputSchema = lazySchema(() => z.strictObject(pageFields()));
export type ListInput = z.infer<typeof ListInputSchema>;

export const ListDeployableDevicesInputSchema = lazySchema(() =>
  z.strictObject({
    ...pageFields(),
    groupDependency: z
      .boolean()
      .optional()
      .describe('Include devices whose changes depend on group policies.'),
  })
);
export type ListDeployableDevicesInput = z.infer<typeof ListDeployableDevicesInputSchema>;

export const ListAccessPoliciesInputSchema = lazySchema(() =>
  z.strictObject({
    ...pageFields(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .optional()
      .describe('Return only the policy with this exact name.'),
  })
);
export type ListAccessPoliciesInput = z.infer<typeof ListAccessPoliciesInputSchema>;

export const GetAccessRulesInputSchema = lazySchema(() =>
  z.strictObject({
    policyId: fmcId('Access control policy id, from listAccessPolicies.'),
    ...pageFields(),
  })
);
export type GetAccessRulesInput = z.infer<typeof GetAccessRulesInputSchema>;

export const GetPendingChangesInputSchema = lazySchema(() =>
  z.strictObject({
    deviceId: fmcId('Device id, from listDeployableDevices or listDevices.'),
    ...pageFields(),
    filter: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe('FMC filter expression. FMC applies it only with expanded true.'),
  })
);
export type GetPendingChangesInput = z.infer<typeof GetPendingChangesInputSchema>;

export const GetDeploymentStatusInputSchema = lazySchema(() =>
  z.strictObject({
    taskId: z
      .string()
      .regex(/^[A-Za-z0-9-]+$/, 'taskId must be the task id that FMC returned')
      .max(64)
      .describe(
        'Task id returned by deployToDevices (metadata.task.id), a numeric string such as 4294969664.'
      ),
    domainUUID: domainUUID(),
  })
);
export type GetDeploymentStatusInput = z.infer<typeof GetDeploymentStatusInputSchema>;

export const DeployToDevicesInputSchema = lazySchema(() =>
  z.strictObject({
    deviceIds: z
      .array(z.guid().max(36))
      .min(1)
      .max(DEPLOY_DEVICES_MAX)
      .describe(
        'Ids of the devices to deploy to, from listDeployableDevices. At most 50 per call (a connector limit).'
      ),
    version: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .describe(
        'The version value listDeployableDevices returned for the device, passed unchanged.'
      ),
    forceDeploy: z
      .boolean()
      .default(false)
      .describe('Deploy even when FMC sees no changes. Default false.'),
    ignoreWarning: z
      .boolean()
      .default(false)
      .describe('Deploy even when FMC reports warnings. Default false.'),
    deploymentNote: z
      .string()
      .max(512)
      .optional()
      .describe('Note stored with the deployment, up to 512 characters.'),
    domainUUID: domainUUID(),
  })
);
export type DeployToDevicesInput = z.infer<typeof DeployToDevicesInputSchema>;

export const GetNetworkGroupInputSchema = lazySchema(() =>
  z.strictObject({
    groupId: fmcId('Network group id.'),
    domainUUID: domainUUID(),
  })
);
export type GetNetworkGroupInput = z.infer<typeof GetNetworkGroupInputSchema>;

export const GetNetworkObjectInputSchema = lazySchema(() =>
  z.strictObject({
    objectType: z
      .enum(NETWORK_OBJECT_TYPE_NAMES)
      .describe('Object type: host, network, range or fqdn.'),
    objectId: fmcId('Network object id.'),
    domainUUID: domainUUID(),
  })
);
export type GetNetworkObjectInput = z.infer<typeof GetNetworkObjectInputSchema>;

export const CreateNetworkObjectInputSchema = lazySchema(() =>
  z
    .strictObject({
      objectType: z
        .enum(NETWORK_OBJECT_TYPE_NAMES)
        .describe('Object type: host (one IP), network (CIDR), range (start-end) or fqdn.'),
      name: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .describe(
          'Object name, unique per object type in FMC, up to 64 characters, for example blocked-198.51.100.7.'
        ),
      value: z
        .string()
        .trim()
        .min(1)
        .max(512)
        .describe(
          'IP address (host), CIDR (network), start-end (range) or domain name (fqdn), for example 198.51.100.7. Checked against objectType.'
        ),
      description: z
        .string()
        .max(1024)
        .optional()
        .describe('Object description, up to 1024 characters.'),
      dnsResolution: z
        .enum(DNS_RESOLUTIONS)
        .optional()
        .describe('fqdn only: which addresses FMC resolves. Default IPV4_AND_IPV6.'),
      overridable: z.boolean().optional().describe('Allow per-device overrides of the object.'),
      domainUUID: domainUUID(),
    })
    .refine((input) => input.dnsResolution === undefined || input.objectType === 'fqdn', {
      message: 'dnsResolution is accepted only with objectType fqdn',
      path: ['dnsResolution'],
    })
    .superRefine((input, refinement) => {
      const format = VALUE_FORMATS[input.objectType];
      if (!format.check(input.value)) {
        refinement.addIssue({
          code: 'custom',
          message: format.message,
          path: ['value'],
        });
      }
    })
);
export type CreateNetworkObjectInput = z.infer<typeof CreateNetworkObjectInputSchema>;

export const AddToNetworkGroupInputSchema = lazySchema(() =>
  z
    .strictObject({
      groupId: fmcId('Network group id, from getNetworkGroup.'),
      objectId: fmcId(
        'Id of the network object to add. Give objectId or literalValue, not both.'
      ).optional(),
      objectType: z
        .enum(GROUP_MEMBER_TYPES)
        .optional()
        .describe(
          'Type of the object to add (Host, Network, Range, FQDN or NetworkGroup); required with objectId.'
        ),
      literalValue: literalValue(
        'IP address or CIDR to add as a literal member, for example 198.51.100.7 or 198.51.100.0/24.'
      ),
      domainUUID: domainUUID(),
    })
    .refine(exactlyOneMember, {
      message: 'Give exactly one of objectId or literalValue',
    })
    .refine(objectTypeWithObjectId, {
      message: 'objectType is required with objectId and used only with objectId',
      path: ['objectType'],
    })
);
export type AddToNetworkGroupInput = z.infer<typeof AddToNetworkGroupInputSchema>;

export const RemoveFromNetworkGroupInputSchema = lazySchema(() =>
  z
    .strictObject({
      groupId: fmcId('Network group id, from getNetworkGroup.'),
      objectId: fmcId(
        'Id of the member object to remove. Give objectId or literalValue, not both.'
      ).optional(),
      objectType: z
        .enum(GROUP_MEMBER_TYPES)
        .optional()
        .describe(
          'Type of the object to remove (Host, Network, Range, FQDN or NetworkGroup); required with objectId.'
        ),
      literalValue: literalValue('Literal IP address or CIDR to remove.'),
      domainUUID: domainUUID(),
    })
    .refine(exactlyOneMember, {
      message: 'Give exactly one of objectId or literalValue',
    })
    .refine(objectTypeWithObjectId, {
      message: 'objectType is required with objectId and used only with objectId',
      path: ['objectType'],
    })
);
export type RemoveFromNetworkGroupInput = z.infer<typeof RemoveFromNetworkGroupInputSchema>;

export const CreateAccessRuleInputSchema = lazySchema(() =>
  z
    .strictObject({
      policyId: fmcId('Access control policy id, from listAccessPolicies.'),
      name: z
        .string()
        .trim()
        .min(1)
        .max(50)
        .describe('Rule name, up to 50 characters, so the rule is recognisable in FMC.'),
      action: z.enum(RULE_ACTIONS).describe('What the rule does with matching traffic.'),
      enabled: z
        .boolean()
        .optional()
        .describe('Whether the rule is enabled. FMC default when omitted.'),
      sourceNetworkIds: networkRefs(
        'Source networks, each { id, type } with the type FMC returns for the object, for example { id, type: NetworkGroup } for a group from getNetworkGroup.'
      ),
      destinationNetworkIds: networkRefs(
        'Destination networks, each { id, type } with the type FMC returns for the object, for example { id, type: NetworkGroup } for a group from getNetworkGroup.'
      ),
      sourceZoneIds: idList('Source security zone ids, from listSecurityZones.'),
      destinationZoneIds: idList('Destination security zone ids, from listSecurityZones.'),
      logBegin: z
        .boolean()
        .optional()
        .describe('Log at the beginning of the connection. Needs sendEventsToFMC true.'),
      logEnd: z
        .boolean()
        .optional()
        .describe('Log at the end of the connection. Needs sendEventsToFMC true.'),
      sendEventsToFMC: z
        .boolean()
        .optional()
        .describe(
          'Send connection events to FMC. FMC rejects logBegin or logEnd true without it, because the rule has no other event destination.'
        ),
      section: z
        .enum(RULE_SECTIONS)
        .optional()
        .describe('Policy section for the rule: mandatory (evaluated first) or default.'),
      insertBefore: z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .optional()
        .describe(
          'Rule index (1 is the first rule, as in metadata.ruleIndex), not a rule id. Insert the rule before it.'
        ),
      insertAfter: z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .optional()
        .describe(
          'Rule index (1 is the first rule, as in metadata.ruleIndex), not a rule id. Insert the rule after it.'
        ),
      domainUUID: domainUUID(),
    })
    .refine((input) => input.insertBefore === undefined || input.insertAfter === undefined, {
      message: 'Give insertBefore or insertAfter, not both',
      path: ['insertAfter'],
    })
);
export type CreateAccessRuleInput = z.infer<typeof CreateAccessRuleInputSchema>;
