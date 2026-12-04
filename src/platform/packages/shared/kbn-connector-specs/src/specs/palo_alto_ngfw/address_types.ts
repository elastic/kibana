/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ADDRESS_TYPES, MAX_ADDRESS, MAX_IP, MAX_IP_CIDR, MAX_TEXT } from './constants';
import {
  listWindowFields,
  nameField,
  nameListField,
  optionalNameField,
  sharedField,
  textField,
} from './types';

/** An address, network (CIDR), for blockIp and unblockIp. */
const blockTargetField = (what: string) =>
  z
    .union([
      z.ipv4().max(MAX_IP),
      z.ipv6().max(MAX_IP),
      z.cidrv4().max(MAX_IP_CIDR),
      z.cidrv6().max(MAX_IP_CIDR),
    ])
    .describe(what);

export const CreateAddressInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('Address object name, for example kbn-host-192.0.2.10'),
      type: z
        .enum(ADDRESS_TYPES)
        .describe('Value type: ip-netmask (IP or CIDR), ip-range, ip-wildcard or fqdn'),
      value: z
        .string()
        .trim()
        .min(1)
        .max(MAX_ADDRESS)
        .describe(
          'Value matching type, for example 192.0.2.10, 192.0.2.0/24, 192.0.2.1-192.0.2.9 or host.example.com'
        ),
      description: textField('Description'),
      tags: nameListField('Existing tag names to attach').optional(),
      shared: sharedField(),
    })
    .strict()
);
export type CreateAddressInput = z.infer<typeof CreateAddressInputSchema>;

export const AddressByNameInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('Address object name'),
      shared: sharedField(),
    })
    .strict()
);
export type AddressByNameInput = z.infer<typeof AddressByNameInputSchema>;

export const BlockIpInputSchema = lazySchema(() =>
  z
    .object({
      ip: blockTargetField('IPv4 or IPv6 address or CIDR to block, for example 192.0.2.10'),
      groupName: nameField('Existing static address group used by a deny rule'),
      objectName: optionalNameField(
        'Address object name. Default: blk- plus the address, with / and : replaced by _ (192.0.2.10 -> blk-192.0.2.10)'
      ),
      shared: sharedField(),
    })
    .strict()
);
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;

export const UnblockIpInputSchema = lazySchema(() =>
  z
    .object({
      ip: blockTargetField('The IPv4 or IPv6 address or CIDR that was blocked'),
      groupName: nameField('The block address group'),
      objectName: optionalNameField(
        'Address object name; default derived from ip the same way blockIp derives it'
      ),
      deleteObject: z
        .boolean()
        .optional()
        .describe('true: also delete the address object after removing it from the group'),
      shared: sharedField(),
    })
    .strict()
);
export type UnblockIpInput = z.infer<typeof UnblockIpInputSchema>;

export const CreateAddressGroupInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('Address group name'),
      groupType: z
        .enum(['static', 'dynamic'])
        .describe('static: a list of members; dynamic: a tag filter'),
      members: nameListField('static only: address object or group names').optional(),
      filter: z
        .string()
        .trim()
        .min(1)
        .max(MAX_TEXT)
        .optional()
        .describe("dynamic only: tag match expression, for example 'bad-ip' or 'a' and 'b'"),
      description: textField('Description'),
      shared: sharedField(),
    })
    .strict()
);
export type CreateAddressGroupInput = z.infer<typeof CreateAddressGroupInputSchema>;

export const EditAddressGroupInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('Static address group name'),
      add: nameListField('Members to add (address object or group names)').optional(),
      remove: nameListField('Members to remove').optional(),
      shared: sharedField(),
    })
    .strict()
);
export type EditAddressGroupInput = z.infer<typeof EditAddressGroupInputSchema>;

export const GroupByNameInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('Address group name'),
      shared: sharedField(),
    })
    .strict()
);
export type GroupByNameInput = z.infer<typeof GroupByNameInputSchema>;

export const SharedOnlyInputSchema = lazySchema(() =>
  z
    .object({
      shared: sharedField(),
      ...listWindowFields(),
    })
    .strict()
);
export type SharedOnlyInput = z.infer<typeof SharedOnlyInputSchema>;
