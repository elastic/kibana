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
  BLOCK_REQUESTS,
  DEFAULT_PARTITION,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  SKIP_MAX,
} from './constants';

/** One BIG-IP path segment: not blank, not a dot segment, no / or ~ (BIG-IP path separators). */
const segment = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^/~]+$/, 'must not contain / or ~')
    .refine((value) => value !== '.' && value !== '..', 'must not be . or ..');

const nameField = (description: string, max: number) => segment(max).describe(description);

const partitionField = () =>
  segment(64)
    .default(DEFAULT_PARTITION)
    .describe('Administrative partition of the object. Defaults to Common.');

const topField = () =>
  z
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE_MAX)
    .default(PAGE_SIZE_DEFAULT)
    .describe(`Page size (1-${PAGE_SIZE_MAX}). Defaults to ${PAGE_SIZE_DEFAULT}.`);

const skipField = () =>
  z
    .number()
    .int()
    .min(0)
    .max(SKIP_MAX)
    .optional()
    .describe('Number of items to skip, used with top to read the next page.');

// The longest valid texts: IPv4 15, IPv4 CIDR 18, IPv4-mapped IPv6 45 and IPv6 CIDR 49 characters.
const ipAddressField = () => z.union([z.ipv4().max(15), z.ipv6().max(45)]);

const ipOrCidrField = () =>
  z.union([z.ipv4().max(15), z.ipv6().max(45), z.cidrv4().max(18), z.cidrv6().max(49)]);

/**
 * blockIp is an agent tool: a broader block, up to 0.0.0.0/0, could stop all traffic through the
 * deny rule, so an IPv4 CIDR needs /8 or longer and an IPv6 CIDR /16 or longer.
 */
const blockIpField = () =>
  ipOrCidrField().refine(
    (value) => {
      const [, prefix] = value.split('/');
      return prefix === undefined || Number(prefix) >= (value.includes(':') ? 16 : 8);
    },
    { message: 'A CIDR must be /8 or longer for IPv4 and /16 or longer for IPv6' }
  );

const policyIdField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'must be a BIG-IP ASM policy id')
    .describe('ASM policy id from listAsmPolicies, a hash such as v5rFB_3hzD8yWTKNIPIT_g.');

const addressListName = () => nameField('Address list name, for example blocklist.', 255);
const poolName = () => nameField('Pool name, for example web-pool.', 255);
const memberName = () =>
  nameField('Pool member as node:port, for example web-01:80 or 10.0.0.5:80.', 300);

export const ListAddressListsInputSchema = lazySchema(() =>
  z.strictObject({
    top: topField(),
    skip: skipField(),
    select: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Comma-separated properties to return, for example name,fullPath,addresses.'),
  })
);
export type ListAddressListsInput = z.infer<typeof ListAddressListsInputSchema>;

export const GetAddressListInputSchema = lazySchema(() =>
  z.strictObject({ name: addressListName(), partition: partitionField() })
);
export type GetAddressListInput = z.infer<typeof GetAddressListInputSchema>;

export const CreateAddressListInputSchema = lazySchema(() =>
  z.strictObject({
    name: addressListName(),
    partition: partitionField(),
    addresses: z
      .array(ipOrCidrField())
      .min(1)
      .max(1000)
      .describe('At least one IPv4 or IPv6 address or CIDR, for example ["192.0.2.1"].'),
    description: z.string().max(255).optional().describe('Free text stored with the list.'),
  })
);
export type CreateAddressListInput = z.infer<typeof CreateAddressListInputSchema>;

export const AddressListIpInputSchema = lazySchema(() =>
  z.strictObject({
    name: addressListName(),
    partition: partitionField(),
    ip: ipOrCidrField().describe(
      'IPv4 or IPv6 address or CIDR, for example 192.0.2.1 or 198.51.100.0/24.'
    ),
  })
);
export type AddressListIpInput = z.infer<typeof AddressListIpInputSchema>;

export const BlockIpInputSchema = lazySchema(() =>
  z.strictObject({
    name: addressListName(),
    partition: partitionField(),
    ip: blockIpField().describe(
      'IPv4 or IPv6 address or CIDR, for example 192.0.2.1 or 198.51.100.0/24. A CIDR needs /8 or longer (IPv4) or /16 or longer (IPv6).'
    ),
  })
);

export const ListFirewallRulesInputSchema = lazySchema(() =>
  z.strictObject({
    policy: nameField('Firewall policy name, for example edge-policy.', 255),
    partition: partitionField(),
    top: topField(),
    skip: skipField(),
  })
);
export type ListFirewallRulesInput = z.infer<typeof ListFirewallRulesInputSchema>;

export const EmptyInputSchema = lazySchema(() => z.strictObject({}));

export const ListPoolsInputSchema = lazySchema(() =>
  z.strictObject({
    top: topField(),
    skip: skipField(),
    expandSubcollections: z
      .boolean()
      .optional()
      .describe("Set to true to include each pool's members."),
  })
);
export type ListPoolsInput = z.infer<typeof ListPoolsInputSchema>;

export const ListPoolMembersInputSchema = lazySchema(() =>
  z.strictObject({
    pool: poolName(),
    partition: partitionField(),
    top: topField(),
    skip: skipField(),
  })
);
export type ListPoolMembersInput = z.infer<typeof ListPoolMembersInputSchema>;

export const PoolMemberInputSchema = lazySchema(() =>
  z.strictObject({
    pool: poolName(),
    member: memberName(),
    partition: partitionField(),
    memberPartition: segment(64)
      .optional()
      .describe(
        "Partition of the member's node when it differs from the pool's partition, for example Common for a shared node; see the member fullPath in listPoolMembers. Defaults to partition."
      ),
  })
);
export type PoolMemberInput = z.infer<typeof PoolMemberInputSchema>;

export const ListAsmPoliciesInputSchema = lazySchema(() =>
  z.strictObject({
    filter: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe("OData filter, for example name eq 'my_policy'."),
    top: topField(),
    skip: skipField(),
  })
);
export type ListAsmPoliciesInput = z.infer<typeof ListAsmPoliciesInputSchema>;

export const AddAsmIpExceptionInputSchema = lazySchema(() =>
  z.strictObject({
    policyId: policyIdField(),
    ipAddress: ipAddressField().describe('IPv4 or IPv6 address of the exception.'),
    ipMask: ipAddressField()
      .optional()
      .describe('Netmask, for example 255.255.255.255 for one host. Not sent when omitted.'),
    blockRequests: z
      .enum(BLOCK_REQUESTS)
      .default('policy-default')
      .describe(
        "never: the IP is never blocked by the policy. always: requests are blocked when the policy's 'IP is blacklisted' violation is set to Block. policy-default: the policy's normal handling."
      ),
    description: z.string().max(255).optional().describe('Free text stored with the exception.'),
  })
);
export type AddAsmIpExceptionInput = z.infer<typeof AddAsmIpExceptionInputSchema>;

export const ApplyAsmPolicyInputSchema = lazySchema(() =>
  z.strictObject({ policyId: policyIdField() })
);
export type ApplyAsmPolicyInput = z.infer<typeof ApplyAsmPolicyInputSchema>;

export const ListAsmIpExceptionsInputSchema = lazySchema(() =>
  z.strictObject({ policyId: policyIdField(), top: topField(), skip: skipField() })
);
export type ListAsmIpExceptionsInput = z.infer<typeof ListAsmIpExceptionsInputSchema>;
