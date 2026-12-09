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
  MAX_BLOCKED_DOMAIN,
  MAX_COMMENT,
  MAX_FQDN,
  MAX_IPV4_TEXT,
  MAX_MEMBER_BATCH,
  MAX_OBJECT_NAME,
  MAX_SUBNET_TEXT,
} from './constants';
import { nonBlankString, objectNameField, vdomField } from './types';

/** A single IPv4 host address. Ranges, prefixes and the two reserved addresses are refused. */
export const SingleIpv4Schema = lazySchema(() =>
  z
    .ipv4()
    .max(15)
    .refine((value) => value !== '0.0.0.0' && value !== '255.255.255.255', {
      message: 'Use a single routable IPv4 address, not 0.0.0.0 or 255.255.255.255',
    })
);

/** A domain name: labels separated by dots, with no scheme, path, space or wildcard. */
export const DOMAIN_PATTERN =
  /^(?=.{1,253}$)[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?(?:\.[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)+$/;

export const commentField = () =>
  z
    .string()
    .max(MAX_COMMENT)
    .optional()
    .describe('Comment stored on the address object the connector creates.');

const groupNameField = () =>
  objectNameField(
    'Name of the blocklist address group that your deny policy uses. It must already exist: the connector never creates a group or a policy.'
  );

const deleteAddressObjectField = () =>
  z
    .boolean()
    .optional()
    .describe(
      'Also delete the address object once it is out of the group, but only when its name starts with kbn-block- and nothing else references it. Defaults to true; set false to keep the object.'
    );

/** The domain of a managed block: short enough that kbn-block-<domain> is a valid object name. */
const blockedDomainField = (description: string) =>
  z
    .string()
    .min(1)
    .max(MAX_BLOCKED_DOMAIN)
    .regex(DOMAIN_PATTERN, {
      message: 'Use a plain domain name such as bad.example.com, with no scheme, path or space',
    })
    .describe(description);

export const BlockIpInputSchema = lazySchema(() =>
  z
    .object({
      groupName: groupNameField(),
      ip: SingleIpv4Schema.describe(
        'Single IPv4 address to block, for example 203.0.113.10. It is stored as a one-host subnet. Ranges, prefix notation, 0.0.0.0 and 255.255.255.255 are refused before anything is sent.'
      ),
      comment: commentField(),
      vdom: vdomField(),
    })
    .strict()
);
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;

export const UnblockIpInputSchema = lazySchema(() =>
  z
    .object({
      groupName: groupNameField(),
      ip: SingleIpv4Schema.describe(
        'Single IPv4 address to unblock. The connector removes the address object named kbn-block-<ip> from the group.'
      ),
      deleteAddressObject: deleteAddressObjectField(),
      vdom: vdomField(),
    })
    .strict()
);
export type UnblockIpInput = z.infer<typeof UnblockIpInputSchema>;

export const BlockDomainInputSchema = lazySchema(() =>
  z
    .object({
      groupName: groupNameField(),
      domain: blockedDomainField(
        `Domain name to block, for example bad.example.com. At most ${MAX_BLOCKED_DOMAIN} characters, so that the object name kbn-block-<domain> stays inside the ${MAX_OBJECT_NAME}-character FortiOS limit. Traffic is blocked for the addresses the unit resolves the name to.`
      ),
      comment: commentField(),
      vdom: vdomField(),
    })
    .strict()
);
export type BlockDomainInput = z.infer<typeof BlockDomainInputSchema>;

export const UnblockDomainInputSchema = lazySchema(() =>
  z
    .object({
      groupName: groupNameField(),
      domain: blockedDomainField(
        'Domain name to unblock, written as it was blocked, for example bad.example.com. The connector removes the address object named kbn-block-<domain> from the group.'
      ),
      deleteAddressObject: deleteAddressObjectField(),
      vdom: vdomField(),
    })
    .strict()
);
export type UnblockDomainInput = z.infer<typeof UnblockDomainInputSchema>;

const memberListField = (what: string) =>
  z.array(nonBlankString(MAX_OBJECT_NAME)).min(1).max(MAX_MEMBER_BATCH).optional().describe(what);

export const UpdateFirewallAddressGroupInputSchema = lazySchema(() =>
  z
    .object({
      name: objectNameField('Address group to change.'),
      addMembers: memberListField(
        `Names of existing address objects to add, at most ${MAX_MEMBER_BATCH}. Each name is added with its own request; a name already in the group is reported as already present.`
      ),
      removeMembers: memberListField(
        `Names of address objects to remove, at most ${MAX_MEMBER_BATCH}. Each name must be a non-empty string: a blank name stops the action before any request is built. Names that are not members are listed under notFound; a call that only removes names fails, naming them, when none of them is a member.`
      ),
      vdom: vdomField(),
    })
    .strict()
    .refine((value) => (value.addMembers?.length ?? 0) + (value.removeMembers?.length ?? 0) > 0, {
      message: 'Give at least one name in addMembers or removeMembers',
    })
);
export type UpdateFirewallAddressGroupInput = z.infer<typeof UpdateFirewallAddressGroupInputSchema>;

export const CreateFirewallAddressInputSchema = lazySchema(() =>
  z
    .object({
      name: objectNameField('Name of the new address object.'),
      type: z
        .enum(['ipmask', 'iprange', 'fqdn', 'geography'])
        .describe(
          'Kind of address object: ipmask for a subnet, iprange for an address range, fqdn for a domain name, geography for a country. The type of an object cannot be changed afterwards.'
        ),
      subnet: z
        .string()
        .max(MAX_SUBNET_TEXT)
        .regex(/^\d{1,3}(\.\d{1,3}){3} \d{1,3}(\.\d{1,3}){3}$/, {
          message:
            'Use an address and mask separated by a space, for example 10.50.0.0 255.255.240.0',
        })
        .optional()
        .describe(
          `For ipmask: the address and the mask separated by a space, for example 10.50.0.0 255.255.240.0. A single host is <ip> 255.255.255.255. Prefix notation is not accepted, and the longest valid value is ${MAX_SUBNET_TEXT} characters.`
        ),
      startIp: z
        .ipv4()
        .max(MAX_IPV4_TEXT)
        .optional()
        .describe('For iprange: the first address of the range.'),
      endIp: z
        .ipv4()
        .max(MAX_IPV4_TEXT)
        .optional()
        .describe('For iprange: the last address of the range.'),
      fqdn: z
        .string()
        .max(MAX_FQDN)
        .regex(DOMAIN_PATTERN, { message: 'Use a plain domain name such as example.com' })
        .optional()
        .describe('For fqdn: the fully qualified domain name.'),
      country: z
        .string()
        .length(2)
        .regex(/^[A-Z]{2}$/, {
          message: 'Use an upper-case two-letter country code, for example DE',
        })
        .optional()
        .describe('For geography: the two-letter country code, for example DE.'),
      comment: z.string().max(MAX_COMMENT).optional().describe('Comment stored on the object.'),
      vdom: vdomField(),
    })
    .strict()
    .refine(
      (value) =>
        ({
          ipmask:
            value.subnet !== undefined &&
            !value.startIp &&
            !value.endIp &&
            !value.fqdn &&
            !value.country,
          iprange:
            value.startIp !== undefined &&
            value.endIp !== undefined &&
            !value.subnet &&
            !value.fqdn &&
            !value.country,
          fqdn:
            value.fqdn !== undefined &&
            !value.subnet &&
            !value.startIp &&
            !value.endIp &&
            !value.country,
          geography:
            value.country !== undefined &&
            !value.subnet &&
            !value.startIp &&
            !value.endIp &&
            !value.fqdn,
        })[value.type],
      {
        message:
          'Fill in exactly the value for the chosen type: subnet for ipmask, startIp and endIp for iprange, fqdn for fqdn, country for geography',
      }
    )
);
export type CreateFirewallAddressInput = z.infer<typeof CreateFirewallAddressInputSchema>;

export const DeleteFirewallAddressInputSchema = lazySchema(() =>
  z
    .object({
      name: objectNameField('Address object to delete.'),
      vdom: vdomField(),
    })
    .strict()
);
export type DeleteFirewallAddressInput = z.infer<typeof DeleteFirewallAddressInputSchema>;
